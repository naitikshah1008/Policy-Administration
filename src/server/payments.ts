import { eq } from "drizzle-orm";
import { businessToday, formatDate } from "../domain/dates";
import { formatCents } from "../domain/money";
import type { Db } from "./db";
import { postJournal } from "./ledger";
import { queueNotice } from "./notices";
import { payments, policies } from "./schema";

/**
 * Applies a payment result from the provider. Money is posted once, when the
 * payment succeeds, no matter how many times or in what order events arrive.
 */
export async function applyPaymentUpdate(
  tx: Db,
  input: {
    paymentId: string;
    status: "pending" | "succeeded" | "failed" | "expired";
    amountCents?: number;
    paymentIntentId?: string | null;
    failureMessage?: string;
    now?: Date;
  },
): Promise<string> {
  const now = input.now ?? new Date();
  const [payment] = await tx
    .select()
    .from(payments)
    .where(eq(payments.id, input.paymentId))
    .for("update");
  if (!payment) return "Ignored: unknown payment";
  if (payment.status === "succeeded") return "No change: payment already posted";
  if (payment.status === input.status) return `No change: already ${input.status}`;
  // A late "pending" or "expired" must not undo a final result.
  if (input.status !== "succeeded" && ["failed", "expired"].includes(payment.status)) {
    return `No change: already ${payment.status}`;
  }
  if (input.status === "expired" && payment.status === "pending")
    return "No change: payment is pending";
  if (input.amountCents !== undefined && input.amountCents !== payment.amountCents) {
    throw new Error(`Payment ${payment.id}: provider amount does not match ours`);
  }

  await tx
    .update(payments)
    .set({
      status: input.status,
      paymentIntentId: input.paymentIntentId ?? payment.paymentIntentId,
      failureMessage: input.failureMessage ?? null,
      updatedAt: now,
    })
    .where(eq(payments.id, payment.id));
  if (input.status !== "succeeded") return `Payment ${input.status}`;

  await postJournal(tx, {
    policyId: payment.policyId,
    paymentId: payment.id,
    kind: "payment",
    description: "Payment received",
    effectiveDate: businessToday(now),
    postedAt: now,
    sourceKey: `payment:${payment.id}`,
    debit: "cash",
    credit: "policyholder_receivable",
    amountCents: payment.amountCents,
  });
  const [policy] = await tx.select().from(policies).where(eq(policies.id, payment.policyId));
  await queueNotice(tx, {
    policyId: payment.policyId,
    subject: `Payment received for policy ${policy?.number}`,
    body: `We received your payment of ${formatCents(payment.amountCents)} on ${formatDate(businessToday(now))}.`,
    now,
  });
  return `Payment posted: ${formatCents(payment.amountCents)}`;
}
