import { expect, it } from "vitest";
import { addDays } from "@/domain/dates";
import { earnedPremium } from "@/domain/earned";
import { cancelCoverage, prorate } from "@/domain/premium";

const term = { start: "2027-01-01", end: "2028-01-01" };
const coverages = [
  { id: "gl", name: "General liability", annualCents: 730_000, effectiveFrom: "2027-01-01" },
  { id: "liquor", name: "Liquor liability", annualCents: 365_000, effectiveFrom: "2027-06-24" },
];
const policy = { term, coverages, cancelledEffective: null };

it("splits the premium by days covered", () => {
  const result = earnedPremium(policy, "2027-10-01");
  expect(result.lines.map((l) => [l.days, l.totalDays])).toEqual([
    [273, 365],
    [99, 191],
  ]);
  expect(result).toMatchObject({
    chargedCents: 921_000,
    earnedCents: 645_000,
    unearnedCents: 276_000,
  });
});

it("always equals what cancelling that day would return", () => {
  const awkward = [
    { id: "a", name: "A", annualCents: 99_999, effectiveFrom: "2027-01-01" },
    { id: "b", name: "B", annualCents: 12_347, effectiveFrom: "2027-03-03" },
  ];
  for (let day = 0; day <= 365; day++) {
    const today = addDays(term.start, day);
    const returned = awkward.reduce((sum, c) => {
      const chargedCents = prorate(c.annualCents, term, c.effectiveFrom, term.end).amountCents;
      return sum + cancelCoverage({ ...c, chargedCents }, term, today).returnCents;
    }, 0);
    const result = earnedPremium({ ...policy, coverages: awkward }, today);
    expect(result.unearnedCents, today).toBe(returned);
    expect(result.earnedCents + result.unearnedCents).toBe(result.chargedCents);
  }
});

it("earns nothing before the policy starts and everything once it ends", () => {
  expect(earnedPremium(policy, "2026-12-01")).toMatchObject({ earnedCents: 0 });
  expect(earnedPremium(policy, "2029-01-01")).toMatchObject({ unearnedCents: 0 });
});

it("stops at a cancellation, including one set for a future date", () => {
  const cancelled = { ...policy, cancelledEffective: "2027-10-01" };
  expect(earnedPremium(cancelled, "2027-12-01")).toMatchObject({
    chargedCents: 645_000,
    earnedCents: 645_000,
    unearnedCents: 0,
  });
  const before = earnedPremium(cancelled, "2027-09-21");
  expect(before.chargedCents).toBe(645_000);
  expect(before.unearnedCents).toBe(30_000); // ten more days at $20 + $10
});
