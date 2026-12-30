import { asc, desc, eq, inArray, sql } from "drizzle-orm";
import { businessToday } from "../domain/dates";
import { coverEnds, prorate } from "../domain/premium";
import type { Db } from "./db";
import {
  coverages,
  coverageVersions,
  customers,
  journals,
  notices,
  payments,
  policies,
  policyActions,
  postings,
  providerEvents,
  refunds,
} from "./schema";

export type PolicyStatus = "upcoming" | "active" | "expired" | "cancelled" | "cancelling";

export function policyStatus(
  policy: { startDate: string; endDate: string; cancelledEffective: string | null },
  today = businessToday(),
): PolicyStatus {
  if (policy.cancelledEffective) {
    return policy.cancelledEffective > today ? "cancelling" : "cancelled";
  }
  if (today < policy.startDate) return "upcoming";
  return today >= policy.endDate ? "expired" : "active";
}

export async function getPolicyView(db: Db, policyId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(policyId)) return null;
  const [row] = await db
    .select({ policy: policies, customer: customers })
    .from(policies)
    .innerJoin(customers, eq(policies.customerId, customers.id))
    .where(eq(policies.id, policyId));
  if (!row) return null;

  const [coverageRows, actions, journalRows, paymentRows, refundRows, noticeRows] =
    await Promise.all([
      db.select().from(coverages).where(eq(coverages.policyId, policyId)),
      db
        .select()
        .from(policyActions)
        .where(eq(policyActions.policyId, policyId))
        .orderBy(asc(policyActions.seq)),
      db.select().from(journals).where(eq(journals.policyId, policyId)).orderBy(asc(journals.seq)),
      db
        .select()
        .from(payments)
        .where(eq(payments.policyId, policyId))
        .orderBy(asc(payments.createdAt)),
      db.select().from(refunds).where(eq(refunds.policyId, policyId)),
      db
        .select()
        .from(notices)
        .where(eq(notices.policyId, policyId))
        .orderBy(desc(notices.createdAt)),
    ]);
  const coverageIds = coverageRows.map((c) => c.id);
  const journalIds = journalRows.map((j) => j.id);
  const [versionRows, postingRows] = await Promise.all([
    coverageIds.length
      ? db
          .select()
          .from(coverageVersions)
          .where(inArray(coverageVersions.coverageId, coverageIds))
          .orderBy(asc(coverageVersions.version))
      : [],
    journalIds.length
      ? db.select().from(postings).where(inArray(postings.journalId, journalIds))
      : [],
  ]);

  let balance = 0;
  const ledger = journalRows.map((journal) => {
    const lines = postingRows.filter((p) => p.journalId === journal.id);
    const amountCents = lines
      .filter((p) => p.account === "policyholder_receivable")
      .reduce((sum, p) => sum + p.amountCents, 0);
    balance += amountCents;
    const refund = refundRows.find((r) => r.id === journal.refundId);
    return {
      ...journal,
      amountCents,
      balanceCents: balance,
      postings: lines,
      action: actions.find((a) => a.id === journal.actionId) ?? null,
      payment: paymentRows.find((p) => p.id === journal.paymentId) ?? null,
      refund: refund ?? null,
    };
  });
  const sumOf = (kinds: string[]) =>
    ledger.filter((l) => kinds.includes(l.kind)).reduce((sum, l) => sum + l.amountCents, 0);

  const { policy } = row;
  const term = { start: policy.startDate, end: policy.endDate };
  return {
    ...row,
    term,
    status: policyStatus(policy),
    coverages: coverageRows
      .map((coverage) => {
        const versions = versionRows.filter((v) => v.coverageId === coverage.id);
        const effectiveFrom = versions.at(-1)?.effectiveFrom ?? policy.startDate;
        const removedFrom = versions.at(-1)?.effectiveTo ?? null;
        // Up to the day cover ends, so these always add up to the premium in the ledger.
        const endsOn = coverEnds(term, policy.cancelledEffective, removedFrom);
        const { amountCents } = prorate(coverage.annualCents, term, effectiveFrom, endsOn);
        return {
          ...coverage,
          versions,
          effectiveFrom,
          removedFrom,
          endsOn,
          premiumCents: amountCents,
        };
      })
      .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom)),
    /** Premium effect of each action, so history can say what a change cost. */
    actions: actions.map((action) => ({
      ...action,
      premiumCents: ledger
        .filter((l) => l.actionId === action.id && !l.refundId)
        .reduce((sum, l) => sum + l.amountCents, 0),
    })),
    /** Entries that change what the customer owes. */
    statement: ledger.filter((l) => l.kind !== "refund_settled"),
    settlements: ledger.filter((l) => l.kind === "refund_settled"),
    payments: paymentRows,
    refunds: refundRows,
    notices: noticeRows,
    totals: {
      premiumCents: sumOf(["charge", "reversal", "corrected_charge", "cancellation_credit"]),
      paidCents: -sumOf(["payment"]),
      refundedCents: sumOf(["refund", "refund_failed"]),
      balanceCents: balance,
      pendingCents: paymentRows
        .filter((p) => p.status === "pending")
        .reduce((sum, p) => sum + p.amountCents, 0),
    },
  };
}

export type PolicyView = NonNullable<Awaited<ReturnType<typeof getPolicyView>>>;

export async function listPolicies(db: Db, customerId?: string) {
  const rows = await db
    .select({ policy: policies, customer: customers })
    .from(policies)
    .innerJoin(customers, eq(policies.customerId, customers.id))
    .where(customerId ? eq(policies.customerId, customerId) : undefined)
    .orderBy(desc(policies.createdAt));
  const ids = rows.map((r) => r.policy.id);
  if (ids.length === 0) return [];
  const [lines, paymentRows] = await Promise.all([
    db
      .select({ policyId: journals.policyId, amountCents: postings.amountCents })
      .from(postings)
      .innerJoin(journals, eq(postings.journalId, journals.id))
      .where(eq(postings.account, "policyholder_receivable")),
    db
      .select()
      .from(payments)
      .where(inArray(payments.policyId, ids))
      .orderBy(asc(payments.createdAt)),
  ]);
  return rows.map(({ policy, customer }) => ({
    ...policy,
    customerName: customer.name,
    status: policyStatus(policy),
    balanceCents: lines
      .filter((l) => l.policyId === policy.id)
      .reduce((sum, l) => sum + l.amountCents, 0),
    lastPayment: paymentRows
      .filter((p) => p.policyId === policy.id && p.status !== "expired")
      .at(-1),
  }));
}

export async function listEvents(db: Db) {
  return db
    .select({
      id: providerEvents.id,
      provider: providerEvents.provider,
      type: providerEvents.type,
      objectId: providerEvents.objectId,
      outcome: providerEvents.outcome,
      deliveries: providerEvents.deliveries,
      receivedAt: providerEvents.receivedAt,
      policyId: providerEvents.policyId,
      policyNumber: policies.number,
      status: sql<string | null>`${providerEvents.payload}->>'status'`,
      emailSubject: notices.subject,
    })
    .from(providerEvents)
    .leftJoin(policies, eq(providerEvents.policyId, policies.id))
    .leftJoin(notices, eq(providerEvents.objectId, notices.providerId))
    .orderBy(desc(providerEvents.receivedAt))
    .limit(200);
}
