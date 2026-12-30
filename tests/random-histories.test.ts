import { and, eq, inArray, sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { addDays, daysBetween } from "@/domain/dates";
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
import { coverages, customers, payments, postings, refunds } from "@/server/schema";

const START = "2027-01-01";
const END = "2028-01-01";
const broker = { name: "Test Broker" };

/** Repeatable random numbers, so a failure can be reproduced from its seed. */
function random(seed: number) {
  let state = seed;
  return (max: number) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * max);
  };
}

/** Premium worked out separately from the app's own code, as a cross-check. */
const premium = (annual: number, from: string, to: string) =>
  Math.floor((annual * Math.max(0, daysBetween(from, to))) / 365 + 0.5);

async function pay(db: Db, policyId: string, amountCents: number) {
  const [p] = await db
    .insert(payments)
    .values({ policyId, amountCents, status: "open", provider: "simulated" })
    .returning();
  const paymentId = p?.id ?? "";
  await db.transaction((tx) => applyPaymentUpdate(tx, { paymentId, status: "succeeded" }));
}

it("always owes premium minus payments, whatever order things happen in", async () => {
  const db = await openLocalDb();
  const [customer] = await db
    .insert(customers)
    .values({ name: "Test Co", contactName: "Pat", email: "pat@example.com" })
    .returning();

  let cancelledAfterRemoval = 0;
  for (let seed = 1; seed <= 120; seed++) {
    const next = random(seed);
    const anyDate = () => addDays(START, next(365));
    const baseAnnual = 50_000 + next(2_000_000);
    const policyId = await issuePolicy(db, broker, {
      customerId: customer?.id ?? "",
      limit: "1m-2m",
      startDate: START,
      endDate: END,
      annualCents: baseAnnual,
    });
    const lines = [{ code: "general-liability", annual: baseAnnual, from: START, to: END }];
    let coverEnds = END;

    for (let step = 0; step < 12; step++) {
      const action = next(7);
      const balance = await receivableBalance(db, policyId);
      const cancelled = coverEnds !== END;
      const code = (["liquor", "hired-auto"] as const)[next(2)] ?? "liquor";
      const existing = lines.find((l) => l.code === code);
      if (action <= 1 && balance > 0) await pay(db, policyId, balance);
      else if (action === 2 && !existing && !cancelled) {
        const line = { code, annual: 1_000 + next(500_000), from: anyDate(), to: END };
        await addCoverage(db, broker, {
          policyId,
          code,
          annualCents: line.annual,
          effectiveFrom: line.from,
        });
        lines.push(line);
      } else if (action === 6 && existing?.to === END && !cancelled) {
        const to = addDays(existing.from, next(daysBetween(existing.from, END)));
        const [row] = await db
          .select()
          .from(coverages)
          .where(and(eq(coverages.policyId, policyId), eq(coverages.code, code)));
        await removeCoverage(db, broker, {
          policyId,
          coverageId: row?.id ?? "",
          effectiveDate: to,
          reason: "Random",
        });
        existing.to = to;
      } else if (action === 3 && existing?.to === END && !cancelled) {
        const from = anyDate();
        if (from === existing.from) continue;
        const [row] = await db
          .select()
          .from(coverages)
          .where(and(eq(coverages.policyId, policyId), eq(coverages.code, code)));
        await correctCoverageDate(db, broker, {
          policyId,
          coverageId: row?.id ?? "",
          effectiveFrom: from,
          reason: "Random",
        });
        existing.from = from;
      } else if (action === 4 && balance < 0) await refundCredit(db, broker, policyId);
      else if (action === 5 && step > 7 && !cancelled) {
        coverEnds = anyDate();
        if (lines.some((l) => l.to !== END)) cancelledAfterRemoval++;
        await cancelPolicy(db, broker, { policyId, effectiveDate: coverEnds, reason: "Random" });
      }

      const endOf = (removed: string) => [removed, coverEnds].sort()[0] ?? END;
      const owed = lines.reduce((sum, l) => sum + premium(l.annual, l.from, endOf(l.to)), 0);
      const paid = (await db.select().from(payments).where(eq(payments.policyId, policyId))).reduce(
        (sum, p) => sum + p.amountCents,
        0,
      );
      const returned = (
        await db
          .select()
          .from(refunds)
          .where(
            and(eq(refunds.policyId, policyId), inArray(refunds.status, ["pending", "succeeded"])),
          )
      ).reduce((sum, r) => sum + r.amountCents, 0);
      expect(await receivableBalance(db, policyId), `seed ${seed}, step ${step}`).toBe(
        owed - paid + returned,
      );
      expect(returned, `seed ${seed}: refunded more than was paid`).toBeLessThanOrEqual(paid);
    }
    const view = await getPolicyView(db, policyId);
    if (!view) throw new Error("Policy not found");
    const { chargedCents } = earnedPremium(
      { ...view, cancelledEffective: view.policy.cancelledEffective },
      START,
    );
    expect(chargedCents, `seed ${seed}: premium shown differs from the ledger`).toBe(
      view.totals.premiumCents,
    );
    const shown = view.coverages.reduce((sum, c) => sum + c.premiumCents, 0);
    expect(shown, `seed ${seed}: coverage amounts do not add up to the premium`).toBe(
      view.totals.premiumCents,
    );
  }
  // Make sure the random steps really covered the riskiest case.
  expect(cancelledAfterRemoval).toBeGreaterThan(5);
  const [total] = await db.select({ t: sql<string>`sum(${postings.amountCents})` }).from(postings);
  expect(Number(total?.t)).toBe(0);
}, 60_000);
