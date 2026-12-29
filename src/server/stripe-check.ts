import { eq } from "drizzle-orm";
import type Stripe from "stripe";
import { type AppRecord, type MoneyState, reconcile, type StripeRecord } from "../domain/reconcile";
import type { Db } from "./db";
import { customers, journals, payments, policies, postings, refunds } from "./schema";
import { applyStripePayment, applyStripeRefund, stripe } from "./stripe";

/** Enough for a sandbox. A larger account would check one day at a time. */
const MOST_RECORDS = 1000;

const STATES: Record<string, MoneyState> = {
  succeeded: "moved",
  pending: "waiting",
  processing: "waiting",
  requires_action: "waiting",
};

export async function appRecords(db: Db): Promise<AppRecord[]> {
  const [paymentRows, refundRows, cash] = await Promise.all([
    db.select().from(payments).where(eq(payments.provider, "stripe")),
    db
      .select({ refund: refunds })
      .from(refunds)
      .innerJoin(payments, eq(refunds.paymentId, payments.id))
      .where(eq(payments.provider, "stripe")),
    db
      .select({
        paymentId: journals.paymentId,
        refundId: journals.refundId,
        amountCents: postings.amountCents,
      })
      .from(postings)
      .innerJoin(journals, eq(postings.journalId, journals.id))
      .where(eq(postings.account, "cash")),
  ]);
  const sum = (match: (line: (typeof cash)[number]) => boolean) =>
    cash.filter(match).reduce((total, line) => total + line.amountCents, 0);
  return [
    ...paymentRows.map(
      (p): AppRecord => ({
        kind: "payment",
        id: p.id,
        policyId: p.policyId,
        stripeId: p.paymentIntentId,
        state: STATES[p.status] ?? "none",
        amountCents: p.amountCents,
        // A refund's entries also name the payment they came from, so leave those out.
        ledgerCents: sum((l) => l.paymentId === p.id && !l.refundId),
        createdAt: p.createdAt,
      }),
    ),
    ...refundRows.map(
      ({ refund: r }): AppRecord => ({
        kind: "refund",
        id: r.id,
        policyId: r.policyId,
        stripeId: r.providerRefundId,
        state: STATES[r.status] ?? "none",
        amountCents: r.amountCents,
        // Cash leaving is negative in the ledger. Show it as the amount refunded.
        ledgerCents: 0 - sum((l) => l.refundId === r.id),
        createdAt: r.createdAt,
      }),
    ),
  ];
}

async function collect<T>(list: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of list) {
    items.push(item);
    if (items.length >= MOST_RECORDS) break;
  }
  return items;
}

const toPayment = (p: Stripe.PaymentIntent): StripeRecord => ({
  kind: "payment",
  stripeId: p.id,
  recordId: p.metadata.paymentId ?? null,
  policyId: p.metadata.policyId ?? null,
  // For a payment, "requires action" means the customer never finished.
  state: p.status === "requires_action" ? "none" : (STATES[p.status] ?? "none"),
  amountCents: p.status === "succeeded" ? p.amount_received : p.amount,
  createdAt: new Date(p.created * 1000),
});

const toRefund = (r: Stripe.Refund): StripeRecord => ({
  kind: "refund",
  stripeId: r.id,
  recordId: r.metadata?.refundId ?? null,
  policyId: r.metadata?.policyId ?? null,
  state: STATES[r.status ?? ""] ?? "none",
  amountCents: r.amount,
  createdAt: new Date(r.created * 1000),
});

export async function checkAgainstStripe(db: Db) {
  const [intents, stripeRefunds, records, policyRows] = await Promise.all([
    collect(stripe().paymentIntents.list({ limit: 100 })),
    collect(stripe().refunds.list({ limit: 100 })),
    appRecords(db),
    db
      .select({ id: policies.id, number: policies.number, customer: customers.name })
      .from(policies)
      .innerJoin(customers, eq(policies.customerId, customers.id)),
  ]);
  const check = reconcile(
    records,
    [...intents.map(toPayment), ...stripeRefunds.map(toRefund)],
    new Set(policyRows.map((p) => p.id)),
  );
  return {
    ...check,
    results: check.results.map((r) => ({
      ...r,
      policy: policyRows.find((p) => p.id === r.policyId),
    })),
    incomplete: intents.length >= MOST_RECORDS || stripeRefunds.length >= MOST_RECORDS,
  };
}

/**
 * Fetches one record from Stripe and applies it the same way its webhook would.
 * Returns the policy it belongs to, so anything waiting on it can be sent.
 */
export async function updateFromStripe(db: Db, stripeId: string): Promise<string | undefined> {
  if (stripeId.startsWith("pi_")) {
    const intent = await stripe().paymentIntents.retrieve(stripeId);
    await db.transaction((tx) => applyStripePayment(tx, intent));
    return intent.metadata.policyId;
  }
  const refund = await stripe().refunds.retrieve(stripeId);
  await db.transaction((tx) => applyStripeRefund(tx, refund));
  return refund.metadata?.policyId;
}
