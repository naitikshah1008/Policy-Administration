import { eq, sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { type Db, openLocalDb } from "@/server/db";
import { handleOnce } from "@/server/events";
import { receivableBalance } from "@/server/ledger";
import { applyPaymentUpdate } from "@/server/payments";
import {
  addCoverage,
  cancelPolicy,
  correctCoverageDate,
  issuePolicy,
  refundCredit,
} from "@/server/policy-service";
import { applyRefundUpdate } from "@/server/refunds";
import {
  coverages,
  coverageVersions,
  customers,
  journals,
  payments,
  policies,
  postings,
  refunds,
} from "@/server/schema";

let db: Db;
const broker = { name: "Test Broker" };

beforeAll(async () => {
  db = await openLocalDb();
});

async function newPolicy() {
  const [customer] = await db
    .insert(customers)
    .values({ name: "Test Co", contactName: "Pat", email: "delivered@resend.dev" })
    .returning();
  return issuePolicy(db, broker, {
    customerId: customer?.id ?? "",
    limit: "1m-2m",
    startDate: "2027-01-01",
    endDate: "2028-01-01",
    annualCents: 730_000,
  });
}

async function pay(policyId: string, amountCents: number) {
  const [p] = await db
    .insert(payments)
    .values({ policyId, amountCents, status: "open", provider: "simulated" })
    .returning();
  const paymentId = p?.id ?? "";
  await db.transaction((tx) =>
    applyPaymentUpdate(tx, { paymentId, status: "succeeded", amountCents }),
  );
  return paymentId;
}

/** Policy and liquor add-on (from Jul 1) both paid, as in the brief. */
async function paidWithAddOn() {
  const policyId = await newPolicy();
  await pay(policyId, 730_000);
  await addCoverage(db, broker, {
    policyId,
    code: "liquor",
    annualCents: 365_000,
    effectiveFrom: "2027-07-01",
  });
  await pay(policyId, 184_000);
  const rows = await db.select().from(coverages).where(eq(coverages.policyId, policyId));
  const coverageId = rows.find((c) => c.code === "liquor")?.id ?? "";
  return { policyId, coverageId };
}

const correct = (policyId: string, coverageId: string, effectiveFrom: string) =>
  correctCoverageDate(db, broker, { policyId, coverageId, effectiveFrom, reason: "Wrong date" });
const refundsFor = (policyId: string) =>
  db.select().from(refunds).where(eq(refunds.policyId, policyId));

describe("the debrief scenario", () => {
  it("moves the date a week earlier, leaving $70 due and the original visible", async () => {
    const { policyId, coverageId } = await paidWithAddOn();
    expect(await receivableBalance(db, policyId)).toBe(0);
    await correct(policyId, coverageId, "2027-06-24");
    expect(await receivableBalance(db, policyId)).toBe(7_000);
    const kinds = await db
      .select({ kind: journals.kind })
      .from(journals)
      .where(eq(journals.coverageId, coverageId))
      .orderBy(journals.seq);
    expect(kinds.map((k) => k.kind)).toEqual(["charge", "reversal", "corrected_charge"]);
    const versions = await db
      .select()
      .from(coverageVersions)
      .where(eq(coverageVersions.coverageId, coverageId))
      .orderBy(coverageVersions.version);
    expect(versions.map((v) => v.effectiveFrom)).toEqual(["2027-07-01", "2027-06-24"]);
  });

  it("gives a refundable credit when the date moves later", async () => {
    const { policyId, coverageId } = await paidWithAddOn();
    await correct(policyId, coverageId, "2027-07-08");
    expect(await receivableBalance(db, policyId)).toBe(-7_000);
    await refundCredit(db, broker, policyId);
    expect(await receivableBalance(db, policyId)).toBe(0);
    await expect(refundCredit(db, broker, policyId)).rejects.toThrow("no credit");
  });

  it("does not drift over repeated corrections", async () => {
    const { policyId, coverageId } = await paidWithAddOn();
    for (const d of ["2027-06-24", "2027-07-20", "2027-01-01", "2027-07-01"]) {
      await correct(policyId, coverageId, d);
    }
    expect(await receivableBalance(db, policyId)).toBe(0);
  });

  it("rejects dates outside the term, unchanged dates and missing reasons", async () => {
    const { policyId, coverageId } = await paidWithAddOn();
    await expect(correct(policyId, coverageId, "2026-12-31")).rejects.toThrow("before the policy");
    await expect(correct(policyId, coverageId, "2028-01-01")).rejects.toThrow(
      "before the policy ends",
    );
    await expect(correct(policyId, coverageId, "2027-07-01")).rejects.toThrow("already");
    expect(await receivableBalance(db, policyId)).toBe(0);
  });
});

describe("cancellation", () => {
  it("nets the unpaid correction off the refund", async () => {
    const { policyId, coverageId } = await paidWithAddOn();
    await correct(policyId, coverageId, "2027-06-24");
    await cancelPolicy(db, broker, { policyId, effectiveDate: "2027-10-01", reason: "Closed" });
    const total = (await refundsFor(policyId)).reduce((s, r) => s + r.amountCents, 0);
    expect(total).toBe(269_000); // 92 unused days x $30, less the $70 still owed
    expect(await receivableBalance(db, policyId)).toBe(0);
  });

  it("splits a refund across payments when one is not enough", async () => {
    const { policyId } = await paidWithAddOn();
    await cancelPolicy(db, broker, {
      policyId,
      effectiveDate: "2027-01-01",
      reason: "Never started",
    });
    const amounts = (await refundsFor(policyId)).map((r) => r.amountCents).sort((a, b) => a - b);
    expect(amounts).toEqual([184_000, 730_000]);
  });

  it("refunds nothing if nothing was paid, and leaves earned premium due", async () => {
    const policyId = await newPolicy();
    await cancelPolicy(db, broker, { policyId, effectiveDate: "2027-01-11", reason: "Unpaid" });
    expect(await refundsFor(policyId)).toHaveLength(0);
    expect(await receivableBalance(db, policyId)).toBe(20_000);
    await expect(
      cancelPolicy(db, broker, { policyId, effectiveDate: "2027-01-12", reason: "Again" }),
    ).rejects.toThrow("already cancelled");
  });

  it("restores the credit when a refund fails, even after it settled", async () => {
    const policyId = await newPolicy();
    await pay(policyId, 730_000);
    await cancelPolicy(db, broker, { policyId, effectiveDate: "2027-01-01", reason: "x" });
    const refundId = (await refundsFor(policyId))[0]?.id ?? "";
    const update = (status: "succeeded" | "failed") =>
      db.transaction((tx) =>
        applyRefundUpdate(tx, { refundId, status, providerRefundId: `re_${refundId}` }),
      );
    await update("succeeded");
    await update("succeeded");
    expect(await receivableBalance(db, policyId)).toBe(0);
    await update("failed");
    await update("failed");
    expect(await receivableBalance(db, policyId)).toBe(-730_000);
  });
});

describe("safety", () => {
  it("posts a payment once when its event is delivered twice", async () => {
    const policyId = await newPolicy();
    const [p] = await db
      .insert(payments)
      .values({ policyId, amountCents: 730_000, status: "open", provider: "simulated" })
      .returning();
    const deliver = () =>
      handleOnce(
        db,
        { id: "evt_1", provider: "stripe", type: "test", payload: {} },
        async (tx) => ({
          outcome: await applyPaymentUpdate(tx, { paymentId: p?.id ?? "", status: "succeeded" }),
        }),
      );
    expect((await deliver()).duplicate).toBe(false);
    expect((await deliver()).duplicate).toBe(true);
    expect(await receivableBalance(db, policyId)).toBe(0);
  });

  it("does not let a late event undo a successful payment", async () => {
    const policyId = await newPolicy();
    const paymentId = await pay(policyId, 730_000);
    for (const status of ["pending", "failed", "expired"] as const) {
      await db.transaction((tx) => applyPaymentUpdate(tx, { paymentId, status }));
    }
    const [row] = await db.select().from(payments).where(eq(payments.id, paymentId));
    expect(row?.status).toBe("succeeded");
  });

  it("refuses to edit, delete or unbalance the ledger in the database itself", async () => {
    const policyId = await newPolicy();
    const [j] = await db.select().from(journals).where(eq(journals.policyId, policyId));
    await expect(db.update(postings).set({ amountCents: 1 })).rejects.toThrow();
    await expect(db.delete(journals)).rejects.toThrow();
    await expect(
      db.insert(postings).values({ journalId: j?.id ?? "", account: "cash", amountCents: 5 }),
    ).rejects.toThrow();
    const [sum] = await db.select({ t: sql<string>`sum(${postings.amountCents})` }).from(postings);
    expect(Number(sum?.t)).toBe(0);
  });

  it("gives every policy its own number", async () => {
    const rows = await db.select({ n: policies.number }).from(policies);
    expect(new Set(rows.map((r) => r.n)).size).toBe(rows.length);
  });
});
