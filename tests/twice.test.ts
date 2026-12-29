import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type Db, openLocalDb } from "@/server/db";
import { receivableBalance } from "@/server/ledger";
import { flushOutbox } from "@/server/outbox";
import { applyPaymentUpdate } from "@/server/payments";
import {
  addCoverage,
  cancelPolicy,
  correctCoverageDate,
  issuePolicy,
  refundCredit,
} from "@/server/policy-service";
import { coverages, customers, journals, payments, policies, refunds } from "@/server/schema";
import { startPayment } from "@/server/stripe";

const broker = { name: "Broker" };
let db: Db;
let customerId: string;
let policyId: string;

beforeAll(async () => {
  vi.stubEnv("STRIPE_SECRET_KEY", "");
  vi.stubEnv("RESEND_API_KEY", "");
  db = await openLocalDb();
});

const terms = () => ({
  customerId,
  limit: "1m-2m" as const,
  startDate: "2027-01-01",
  endDate: "2028-01-01",
  annualCents: 730_000,
});

beforeEach(async () => {
  const [customer] = await db
    .insert(customers)
    .values({ name: "Test Co", contactName: "Pat", email: "pat@example.com" })
    .returning();
  customerId = customer?.id ?? "";
  policyId = await issuePolicy(db, broker, terms());
});

/** Runs the same thing twice at the same moment, as a double click or a retry would. */
async function twice(run: () => Promise<unknown>) {
  const results = await Promise.allSettled([run(), run()]);
  return results.filter((r) => r.status === "fulfilled").length;
}
const balance = () => receivableBalance(db, policyId);

async function pay() {
  const [p] = await db
    .insert(payments)
    .values({ policyId, amountCents: await balance(), status: "open", provider: "simulated" })
    .returning();
  const paymentId = p?.id ?? "";
  return () => db.transaction((tx) => applyPaymentUpdate(tx, { paymentId, status: "succeeded" }));
}
async function addLiquor() {
  await addCoverage(db, broker, {
    policyId,
    code: "liquor",
    annualCents: 365_000,
    effectiveFrom: "2027-07-01",
  });
  const rows = await db.select().from(coverages).where(eq(coverages.policyId, policyId));
  return rows.find((c) => c.code === "liquor")?.id ?? "";
}

describe("doing the same thing twice only counts once", () => {
  it("issuing a policy", async () => {
    const requestId = crypto.randomUUID();
    const ids = await Promise.all([
      issuePolicy(db, broker, { ...terms(), requestId }),
      issuePolicy(db, broker, { ...terms(), requestId }),
    ]);
    expect(ids[0]).toBe(ids[1]);
    expect(await receivableBalance(db, requestId)).toBe(730_000);
    const rows = await db.select().from(policies).where(eq(policies.customerId, customerId));
    expect(rows).toHaveLength(2); // the one from beforeEach, and this one
  });

  it("does not mistake a changed form for a repeat", async () => {
    const requestId = crypto.randomUUID();
    await issuePolicy(db, broker, { ...terms(), requestId });
    await expect(
      issuePolicy(db, broker, { ...terms(), annualCents: 999_900, requestId }),
    ).rejects.toThrow("already issued a policy");
  });

  it("adding coverage", async () => {
    expect(await twice(addLiquor)).toBe(1);
    expect(await balance()).toBe(730_000 + 184_000);
  });

  it("correcting a date", async () => {
    const coverageId = await addLiquor();
    const correct = () =>
      correctCoverageDate(db, broker, {
        policyId,
        coverageId,
        effectiveFrom: "2027-06-24",
        reason: "Late",
      });
    expect(await twice(correct)).toBe(1);
    expect(await balance()).toBe(730_000 + 191_000);
  });

  it("opening a checkout", async () => {
    expect(await twice(() => startPayment(db, policyId, "http://localhost"))).toBe(1);
    const open = (await db.select().from(payments).where(eq(payments.policyId, policyId))).filter(
      (p) => p.status === "open",
    );
    expect(open).toHaveLength(1);
  });

  it("confirming a payment", async () => {
    await twice(await pay());
    expect(await balance()).toBe(0);
  });

  it("cancelling, and sending the refund", async () => {
    await (await pay())();
    const cancel = () =>
      cancelPolicy(db, broker, { policyId, effectiveDate: "2027-10-01", reason: "Closed" });
    expect(await twice(cancel)).toBe(1);
    await twice(() => flushOutbox(db, policyId));
    const sent = await db.select().from(refunds).where(eq(refunds.policyId, policyId));
    expect(sent.map((r) => [r.amountCents, r.status])).toEqual([[184_000, "succeeded"]]);
    const settled = await db.select().from(journals).where(eq(journals.policyId, policyId));
    expect(settled.filter((j) => j.kind === "refund_settled")).toHaveLength(1);
    expect(await balance()).toBe(0);
  });

  it("refunding a credit", async () => {
    const coverageId = await addLiquor();
    await (await pay())();
    await correctCoverageDate(db, broker, {
      policyId,
      coverageId,
      effectiveFrom: "2027-07-08",
      reason: "Later",
    });
    expect(await balance()).toBe(-7_000);
    expect(await twice(() => refundCredit(db, broker, policyId))).toBe(1);
    expect(await balance()).toBe(0);
  });
});
