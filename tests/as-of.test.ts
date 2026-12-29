import { and, eq } from "drizzle-orm";
import { beforeAll, expect, it } from "vitest";
import { knownOn } from "@/domain/as-of";
import { type Db, openLocalDb } from "@/server/db";
import { applyPaymentUpdate } from "@/server/payments";
import {
  addCoverage,
  cancelPolicy,
  correctCoverageDate,
  issuePolicy,
} from "@/server/policy-service";
import { getPolicyView, type PolicyView } from "@/server/queries";
import { coverages, customers, payments } from "@/server/schema";

const broker = { name: "Broker" };
const noon = (date: string) => new Date(`${date}T20:00:00Z`);
let view: PolicyView;

async function pay(db: Db, policyId: string, amountCents: number, now: Date) {
  const [p] = await db
    .insert(payments)
    .values({ policyId, amountCents, status: "open", provider: "simulated" })
    .returning();
  await db.transaction((tx) =>
    applyPaymentUpdate(tx, { paymentId: p?.id ?? "", status: "succeeded", now }),
  );
}

/** The brief's scenario on known dates: found on Jul 22, coverage really began Jun 24. */
beforeAll(async () => {
  const db = await openLocalDb();
  const [customer] = await db
    .insert(customers)
    .values({ name: "Test Co", contactName: "Pat", email: "pat@example.com" })
    .returning();
  const policyId = await issuePolicy(
    db,
    broker,
    {
      customerId: customer?.id ?? "",
      limit: "1m-2m",
      startDate: "2027-01-01",
      endDate: "2028-01-01",
      annualCents: 730_000,
    },
    noon("2027-01-01"),
  );
  await pay(db, policyId, 730_000, noon("2027-01-02"));
  await addCoverage(
    db,
    broker,
    { policyId, code: "liquor", annualCents: 365_000, effectiveFrom: "2027-07-01" },
    noon("2027-07-01"),
  );
  await pay(db, policyId, 184_000, noon("2027-07-02"));
  const [liquor] = await db
    .select()
    .from(coverages)
    .where(and(eq(coverages.policyId, policyId), eq(coverages.code, "liquor")));
  await correctCoverageDate(
    db,
    broker,
    { policyId, coverageId: liquor?.id ?? "", effectiveFrom: "2027-06-24", reason: "Late" },
    noon("2027-07-22"),
  );
  await cancelPolicy(
    db,
    broker,
    { policyId, effectiveDate: "2027-10-01", reason: "Closed" },
    noon("2027-09-15"),
  );
  const loaded = await getPolicyView(db, policyId);
  if (!loaded) throw new Error("Policy not found");
  view = loaded;
});

const liquorOn = (date: string) =>
  knownOn(view, date).coverages.find((c) => c.name === "Liquor liability");

it("knows nothing before the policy was issued", () => {
  expect(knownOn(view, "2026-12-31")).toMatchObject({ coverages: [], balanceCents: 0 });
});

it("shows the mistake as it was believed, right up to the day before", () => {
  expect(liquorOn("2027-07-21")).toMatchObject({
    effectiveFrom: "2027-07-01",
    premiumCents: 184_000,
  });
  expect(knownOn(view, "2027-07-21").balanceCents).toBe(0);
});

it("shows the correction from the day it was recorded, not the day it took effect", () => {
  // Cover really began on Jun 24, but nobody had recorded any of it by Jun 30.
  expect(liquorOn("2027-06-30")).toBeUndefined();
  expect(liquorOn("2027-07-22")).toMatchObject({
    effectiveFrom: "2027-06-24",
    premiumCents: 191_000,
  });
  expect(knownOn(view, "2027-07-22").balanceCents).toBe(7_000);
});

it("knows about a cancellation only once it was recorded", () => {
  expect(knownOn(view, "2027-09-14").cancelledFrom).toBeNull();
  expect(knownOn(view, "2027-09-15").cancelledFrom).toBe("2027-10-01");
});

it("shows premium only up to the cancellation once that is known", () => {
  expect(liquorOn("2027-09-14")?.premiumCents).toBe(191_000);
  expect(liquorOn("2027-09-15")?.premiumCents).toBe(99_000); // Jun 24 to Oct 1 at $10 a day
  const { coverages: known, premiumCents } = knownOn(view, "2027-12-31");
  expect(known.reduce((sum, c) => sum + c.premiumCents, 0)).toBe(premiumCents);
});

it("agrees with the current figures when asked about the latest day", () => {
  const { totals } = view;
  expect(knownOn(view, "2027-12-31")).toMatchObject({
    premiumCents: totals.premiumCents,
    paidCents: totals.paidCents,
    refundedCents: totals.refundedCents,
    balanceCents: totals.balanceCents,
  });
});
