import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { knownOn } from "@/domain/as-of";
import { businessToday } from "@/domain/dates";
import { earnedPremium } from "@/domain/earned";
import { type Db, openLocalDb } from "@/server/db";
import { receivableBalance } from "@/server/ledger";
import { applyPaymentUpdate } from "@/server/payments";
import {
  addCoverage,
  cancelPolicy,
  correctCoverageDate,
  issuePolicy,
  refundCredit,
  removeCoverage,
} from "@/server/policy-service";
import { getPolicyView } from "@/server/queries";
import { coverages, customers, notices, payments, refunds } from "@/server/schema";

let db: Db;
const broker = { name: "Test Broker" };
const reason = "No longer serves alcohol";

beforeAll(async () => {
  db = await openLocalDb();
});

async function pay(policyId: string, amountCents: number) {
  const [p] = await db
    .insert(payments)
    .values({ policyId, amountCents, status: "open", provider: "simulated" })
    .returning();
  await db.transaction((tx) =>
    applyPaymentUpdate(tx, { paymentId: p?.id ?? "", status: "succeeded" }),
  );
}

const coverageId = async (policyId: string, code: string) => {
  const [row] = await db
    .select()
    .from(coverages)
    .where(and(eq(coverages.policyId, policyId), eq(coverages.code, code)));
  return row?.id ?? "";
};

/** General liability at $20 a day, and liquor at $10 a day from Jul 1. Everything is paid. */
async function paidPolicy() {
  const [customer] = await db
    .insert(customers)
    .values({ name: "Test Co", contactName: "Pat", email: "delivered@resend.dev" })
    .returning();
  const policyId = await issuePolicy(db, broker, {
    customerId: customer?.id ?? "",
    limit: "1m-2m",
    startDate: "2027-01-01",
    endDate: "2028-01-01",
    annualCents: 730_000,
  });
  await addCoverage(db, broker, {
    policyId,
    code: "liquor",
    annualCents: 365_000,
    effectiveFrom: "2027-07-01",
  });
  await pay(policyId, 914_000);
  return { policyId, liquor: await coverageId(policyId, "liquor") };
}

const remove = (policyId: string, id: string, effectiveDate: string) =>
  removeCoverage(db, broker, { policyId, coverageId: id, effectiveDate, reason });
const cancel = (policyId: string, effectiveDate: string) =>
  cancelPolicy(db, broker, { policyId, effectiveDate, reason: "Closed" });
const refunded = async (policyId: string) =>
  (await db.select().from(refunds).where(eq(refunds.policyId, policyId))).reduce(
    (sum, r) => sum + r.amountCents,
    0,
  );

describe("removing one coverage", () => {
  it("keeps the days used, credits the rest and leaves the policy in place", async () => {
    const { policyId, liquor } = await paidPolicy();
    await remove(policyId, liquor, "2027-10-01");
    expect(await receivableBalance(db, policyId)).toBe(-92_000); // 92 unused days x $10
    expect(await refunded(policyId)).toBe(0); // the credit waits for the broker

    const view = await getPolicyView(db, policyId);
    expect(view?.policy.cancelledEffective).toBeNull();
    const line = view?.coverages.find((c) => c.id === liquor);
    expect(line).toMatchObject({
      effectiveFrom: "2027-07-01",
      endsOn: "2027-10-01",
      premiumCents: 92_000,
    });
    expect(line?.versions).toHaveLength(2);
    expect(view?.totals.premiumCents).toBe(730_000 + 92_000);
    expect(view?.statement.map((l) => l.kind)).toEqual([
      "charge",
      "charge",
      "payment",
      "cancellation_credit",
    ]);

    const sent = await db.select().from(notices).where(eq(notices.policyId, policyId));
    const notice = sent.find((n) => n.subject.endsWith("liquor liability removed"));
    expect(notice?.body).toContain("$920.00");

    await refundCredit(db, broker, policyId);
    expect(await receivableBalance(db, policyId)).toBe(0);
    expect(await refunded(policyId)).toBe(92_000);
  });

  it("works from the corrected date when the start date was fixed first", async () => {
    const { policyId, liquor } = await paidPolicy();
    await correctCoverageDate(db, broker, {
      policyId,
      coverageId: liquor,
      effectiveFrom: "2027-06-24",
      reason: "Wrong date",
    });
    await remove(policyId, liquor, "2027-10-01");
    expect(await receivableBalance(db, policyId)).toBe(7_000 - 92_000);
  });

  it("returns everything if the coverage never began", async () => {
    const { policyId, liquor } = await paidPolicy();
    await remove(policyId, liquor, "2027-07-01");
    expect(await receivableBalance(db, policyId)).toBe(-184_000);
  });
});

describe("cancelling after a removal never returns the same money twice", () => {
  it("returns nothing more for a coverage that had already ended", async () => {
    const { policyId, liquor } = await paidPolicy();
    await remove(policyId, liquor, "2027-10-01");
    await refundCredit(db, broker, policyId);
    await cancel(policyId, "2027-11-01");
    expect(await refunded(policyId)).toBe(92_000 + 61 * 2_000);
    expect(await receivableBalance(db, policyId)).toBe(0);
  });

  it("returns only the extra days when the policy ends before the removal date", async () => {
    const { policyId, liquor } = await paidPolicy();
    await remove(policyId, liquor, "2027-10-01");
    await cancel(policyId, "2027-09-01");
    expect(await refunded(policyId)).toBe(122 * 1_000 + 122 * 2_000);
    expect(await receivableBalance(db, policyId)).toBe(0);
  });

  it("shows on screen what cancelling would really return", async () => {
    const { policyId, liquor } = await paidPolicy();
    await remove(policyId, liquor, "2027-10-01");
    const view = await getPolicyView(db, policyId);
    if (!view) throw new Error("Policy not found");
    const { unearnedCents } = earnedPremium({ ...view, cancelledEffective: null }, "2027-09-01");
    const expected = unearnedCents - view.totals.balanceCents;
    await cancel(policyId, "2027-09-01");
    expect(await refunded(policyId)).toBe(expected);
  });
});

describe("removal rules", () => {
  it("removes once, even when the request arrives twice at the same moment", async () => {
    const { policyId, liquor } = await paidPolicy();
    const results = await Promise.allSettled([
      remove(policyId, liquor, "2027-10-01"),
      remove(policyId, liquor, "2027-10-01"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await receivableBalance(db, policyId)).toBe(-92_000);
  });

  it("refuses anything that does not make sense, and changes nothing", async () => {
    const { policyId, liquor } = await paidPolicy();
    const other = await paidPolicy();
    const gl = await coverageId(policyId, "general-liability");
    await expect(remove(policyId, gl, "2027-10-01")).rejects.toThrow("Cancel the policy");
    await expect(remove(policyId, other.liquor, "2027-10-01")).rejects.toThrow("not found");
    await expect(remove(policyId, liquor, "2027-06-30")).rejects.toThrow("before it begins");
    await expect(remove(policyId, liquor, "2028-01-01")).rejects.toThrow("already ends");
    await expect(remove(policyId, liquor, "soon")).rejects.toThrow("valid end date");
    await expect(
      removeCoverage(db, broker, {
        policyId,
        coverageId: liquor,
        effectiveDate: "2027-10-01",
        reason: " ",
      }),
    ).rejects.toThrow("reason");
    expect(await receivableBalance(db, policyId)).toBe(0);
  });

  it("is final: no correcting, adding again, or removing from a cancelled policy", async () => {
    const { policyId, liquor } = await paidPolicy();
    await remove(policyId, liquor, "2027-10-01");
    await expect(
      correctCoverageDate(db, broker, {
        policyId,
        coverageId: liquor,
        effectiveFrom: "2027-06-24",
        reason: "Wrong date",
      }),
    ).rejects.toThrow("has been removed");
    await expect(
      addCoverage(db, broker, {
        policyId,
        code: "liquor",
        annualCents: 365_000,
        effectiveFrom: "2027-11-01",
      }),
    ).rejects.toThrow("cannot be added again");

    const cancelled = await paidPolicy();
    await cancel(cancelled.policyId, "2027-10-01");
    await expect(remove(cancelled.policyId, cancelled.liquor, "2027-09-01")).rejects.toThrow(
      "already cancelled",
    );
  });
});

it("still shows the coverage in full on a day before the removal was recorded", async () => {
  const { policyId, liquor } = await paidPolicy();
  await removeCoverage(
    db,
    broker,
    { policyId, coverageId: liquor, effectiveDate: "2027-10-01", reason },
    new Date(Date.now() + 5 * 86_400_000),
  );
  const view = await getPolicyView(db, policyId);
  if (!view) throw new Error("Policy not found");
  const on = (date: string) => knownOn(view, date).coverages.find((c) => c.id === liquor);
  expect(on(businessToday())).toMatchObject({ endedEarly: null, premiumCents: 184_000 });
  expect(on("2099-01-01")).toMatchObject({ endedEarly: "2027-10-01", premiumCents: 92_000 });
});
