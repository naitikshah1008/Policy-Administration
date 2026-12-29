import { and, desc, eq, ne } from "drizzle-orm";
import { businessToday } from "../domain/dates";
import { RuleError } from "../domain/premium";
import type { Db } from "./db";
import { postJournal, receivableBalance } from "./ledger";
import { payments, refunds } from "./schema";

/**
 * Turns the account's credit into refunds. A provider refund belongs to one
 * payment, so the credit is spread over payments, newest first, and never
 * exceeds what is left on each. Returns the total refunded.
 */
export async function allocateRefund(
  tx: Db,
  input: { policyId: string; actionId: string; now: Date },
): Promise<number> {
  const credit = -(await receivableBalance(tx, input.policyId));
  if (credit <= 0) return 0;
  const paid = await tx
    .select()
    .from(payments)
    .where(and(eq(payments.policyId, input.policyId), eq(payments.status, "succeeded")))
    .orderBy(desc(payments.createdAt));
  const earlier = await tx
    .select()
    .from(refunds)
    .where(and(eq(refunds.policyId, input.policyId), ne(refunds.status, "failed")));

  let left = credit;
  for (const payment of paid) {
    const used = earlier
      .filter((r) => r.paymentId === payment.id)
      .reduce((sum, r) => sum + r.amountCents, 0);
    const amountCents = Math.min(left, payment.amountCents - used);
    if (amountCents <= 0) continue;
    const [refund] = await tx
      .insert(refunds)
      .values({
        policyId: input.policyId,
        paymentId: payment.id,
        actionId: input.actionId,
        amountCents,
        status: "pending",
        createdAt: input.now,
        updatedAt: input.now,
      })
      .returning();
    if (!refund) throw new Error("Refund was not written");
    await postJournal(tx, {
      policyId: input.policyId,
      actionId: input.actionId,
      paymentId: payment.id,
      refundId: refund.id,
      kind: "refund",
      description: "Refund to original payment method",
      effectiveDate: businessToday(input.now),
      postedAt: input.now,
      sourceKey: `refund:${refund.id}`,
      debit: "policyholder_receivable",
      credit: "refunds_payable",
      amountCents,
    });
    left -= amountCents;
    if (left === 0) break;
  }
  if (left > 0) throw new RuleError("The credit is larger than the payments available to refund.");
  return credit;
}

/** Applies a refund result from the provider. Safe to call repeatedly. */
export async function applyRefundUpdate(
  tx: Db,
  input: {
    refundId: string;
    status: "pending" | "succeeded" | "failed";
    providerRefundId: string;
    failureMessage?: string;
    now?: Date;
  },
): Promise<string> {
  const now = input.now ?? new Date();
  const [refund] = await tx
    .select()
    .from(refunds)
    .where(eq(refunds.id, input.refundId))
    .for("update");
  if (!refund) return "Ignored: unknown refund";
  if (refund.status === "failed") return "No change: refund already failed";
  if (refund.status === input.status && refund.providerRefundId)
    return `No change: already ${input.status}`;
  if (refund.status === "succeeded" && input.status === "pending")
    return "No change: already succeeded";

  await tx
    .update(refunds)
    .set({
      status: input.status,
      providerRefundId: input.providerRefundId,
      failureMessage: input.failureMessage ?? null,
      updatedAt: now,
    })
    .where(eq(refunds.id, refund.id));
  const shared = {
    policyId: refund.policyId,
    actionId: refund.actionId,
    paymentId: refund.paymentId,
    refundId: refund.id,
    effectiveDate: businessToday(now),
    postedAt: now,
    amountCents: refund.amountCents,
  };
  if (input.status === "succeeded") {
    await postJournal(tx, {
      ...shared,
      kind: "refund_settled",
      description: "Refund sent by payment provider",
      sourceKey: `refund-settled:${refund.id}`,
      debit: "refunds_payable",
      credit: "cash",
    });
    return "Refund settled";
  }
  if (input.status === "failed") {
    // Put the credit back on the account. Undo cash too if it had already settled.
    await postJournal(tx, {
      ...shared,
      kind: "refund_failed",
      description: "Refund failed, credit restored",
      sourceKey: `refund-failed:${refund.id}`,
      debit: refund.status === "succeeded" ? "cash" : "refunds_payable",
      credit: "policyholder_receivable",
    });
    return "Refund failed, credit restored";
  }
  return "Refund submitted";
}
