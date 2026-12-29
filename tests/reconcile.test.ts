import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { type AppRecord, reconcile, type StripeRecord } from "@/domain/reconcile";
import { type Db, openLocalDb } from "@/server/db";
import { applyPaymentUpdate } from "@/server/payments";
import { cancelPolicy, issuePolicy } from "@/server/policy-service";
import { applyRefundUpdate } from "@/server/refunds";
import { customers, payments, refunds } from "@/server/schema";
import { appRecords } from "@/server/stripe-check";

const app = (change: Partial<AppRecord> = {}): AppRecord => ({
  kind: "payment",
  id: "ours",
  policyId: "policy",
  stripeId: "pi_1",
  state: "moved",
  amountCents: 7_000,
  ledgerCents: 7_000,
  createdAt: new Date("2027-01-01"),
  ...change,
});
const theirs = (change: Partial<StripeRecord> = {}): StripeRecord => ({
  kind: "payment",
  stripeId: "pi_1",
  recordId: "ours",
  policyId: "policy",
  state: "moved",
  amountCents: 7_000,
  createdAt: new Date("2027-01-01"),
  ...change,
});
const run = (a: AppRecord[], s: StripeRecord[]) => reconcile(a, s, new Set(["policy"]));

describe("comparing with Stripe", () => {
  it("agrees when both sides do", () => {
    const check = run([app()], [theirs()]);
    expect(check.mismatches).toBe(0);
    expect(check.app).toEqual(check.stripe);
    expect(check.app.received).toBe(7_000);
  });

  it.each([
    ["missing from Stripe", app(), [], "Stripe does not"],
    ["a different amount", app(), [theirs({ amountCents: 7_500 })], "differ by $5.00"],
    ["failed at Stripe", app(), [theirs({ state: "none" })], "did not go through"],
    ["not finished at Stripe", app(), [theirs({ state: "waiting" })], "still waiting"],
    ["wrong in the ledger", app({ ledgerCents: 6_900 }), [theirs()], "do not add up"],
  ] as const)("flags a payment that is %s", (_, ours, stripe, note) => {
    const check = run([ours], [...stripe]);
    expect(check.mismatches).toBe(1);
    expect(check.results[0]?.note).toContain(note);
    expect(check.results[0]?.canUpdate).toBe(false);
  });

  it("offers to record money Stripe has and we missed", () => {
    for (const state of ["waiting", "none"] as const) {
      const check = run([app({ state, stripeId: null, ledgerCents: 0 })], [theirs()]);
      expect(check.results[0]).toMatchObject({ outcome: "mismatch", canUpdate: true });
      // The totals must show the gap, not count money we have not recorded.
      expect(check.stripe.received - check.app.received).toBe(7_000);
    }
  });

  it("counts only completed money at Stripe", () => {
    const check = run([app()], [theirs({ state: "waiting" })]);
    expect(check.app.received - check.stripe.received).toBe(7_000);
  });

  it("flags money at Stripe for our policy with no record here", () => {
    const check = run([], [theirs({ recordId: "unknown" })]);
    expect(check.mismatches).toBe(1);
    expect(check.stripe.received - check.app.received).toBe(7_000);
  });

  it("lists the newest first, with problems above everything", () => {
    const day = (n: number) => new Date(Date.UTC(2027, 0, n));
    const pair = (id: string, n: number, change: Partial<StripeRecord> = {}) =>
      [
        app({ id, stripeId: id, state: change.state === "waiting" ? "waiting" : "moved" }),
        theirs({ stripeId: id, recordId: id, createdAt: day(n), ...change }),
      ] as const;
    const pairs = [
      pair("old", 1),
      pair("wrong", 2, { amountCents: 1 }),
      pair("bank", 3, { state: "waiting" }),
      pair("new", 4),
    ];
    const check = run(
      pairs.map(([ours]) => ours),
      pairs.map(([, stripe]) => stripe),
    );
    expect(check.results.map((r) => r.stripeId)).toEqual(["wrong", "new", "bank", "old"]);
  });

  it("does not alarm on waiting, declined or unrelated payments", () => {
    const check = run(
      [
        app({ state: "waiting", ledgerCents: 0 }),
        app({ id: "declined", stripeId: "pi_2", state: "none", ledgerCents: 0 }),
      ],
      [
        theirs({ state: "waiting" }),
        theirs({ stripeId: "pi_2", recordId: "declined", state: "none" }),
        theirs({ stripeId: "pi_3", recordId: "x", policyId: "another-copy" }),
      ],
    );
    expect(check).toMatchObject({ mismatches: 0, waiting: 1, elsewhere: 1 });
  });
});

let db: Db;
beforeAll(async () => {
  db = await openLocalDb();
});

it("reads payments and refunds from the ledger's cash entries", async () => {
  const [customer] = await db
    .insert(customers)
    .values({ name: "Test Co", contactName: "Pat", email: "pat@example.com" })
    .returning();
  const broker = { name: "Broker" };
  const policyId = await issuePolicy(db, broker, {
    customerId: customer?.id ?? "",
    limit: "1m-2m",
    startDate: "2027-01-01",
    endDate: "2028-01-01",
    annualCents: 730_000,
  });
  const [p] = await db
    .insert(payments)
    .values({ policyId, amountCents: 730_000, status: "open", provider: "stripe" })
    .returning();
  await db.transaction((tx) =>
    applyPaymentUpdate(tx, {
      paymentId: p?.id ?? "",
      status: "succeeded",
      paymentIntentId: "pi_1",
    }),
  );
  await cancelPolicy(db, broker, { policyId, effectiveDate: "2027-10-01", reason: "Closed" });
  const find = async (kind: string) => (await appRecords(db)).find((r) => r.kind === kind);
  expect(await find("payment")).toMatchObject({ state: "moved", ledgerCents: 730_000 });
  expect(await find("refund")).toMatchObject({ state: "waiting", ledgerCents: 0 });

  const [r] = await db.select().from(refunds).where(eq(refunds.policyId, policyId));
  const settle = (status: "succeeded" | "failed") =>
    db.transaction((tx) =>
      applyRefundUpdate(tx, { refundId: r?.id ?? "", status, providerRefundId: "re_1" }),
    );
  await settle("succeeded");
  expect(await find("refund")).toMatchObject({ state: "moved", ledgerCents: 184_000 });
  await settle("failed");
  expect(await find("refund")).toMatchObject({ state: "none", ledgerCents: 0 });
});
