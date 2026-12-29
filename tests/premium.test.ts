import { describe, expect, it } from "vitest";
import { addYear, daysBetween, isIsoDate } from "@/domain/dates";
import { formatCents, mulDivRound, parseDollars } from "@/domain/money";
import {
  cancelCoverage,
  prorate,
  rateGeneralLiability,
  validateCoverageDate,
  validateTerm,
} from "@/domain/premium";

const term = { start: "2027-01-01", end: "2028-01-01" };

describe("money", () => {
  it("parses and formats without floats", () => {
    expect(parseDollars("1,234.5")).toBe(123_450);
    expect(parseDollars("0.07")).toBe(7);
    expect(parseDollars("1.234")).toBeNull();
    expect(parseDollars("-5")).toBeNull();
    expect(formatCents(-184_000)).toBe("−$1,840.00");
  });
  it("rounds half up", () => {
    expect(mulDivRound(1, 1, 2)).toBe(1);
    expect(mulDivRound(100, 1, 3)).toBe(33);
  });
});

describe("dates", () => {
  it("rejects dates that do not exist", () => {
    expect(isIsoDate("2027-02-29")).toBe(false);
    expect(isIsoDate("2028-02-29")).toBe(true);
  });
  it("handles leap years", () => {
    expect(daysBetween("2027-06-01", addYear("2027-06-01"))).toBe(366);
  });
});

describe("premium", () => {
  it("charges exactly the annual premium for a full year, leap or not", () => {
    expect(prorate(730_001, term, term.start, term.end).amountCents).toBe(730_001);
    const leap = { start: "2027-06-01", end: "2028-06-01" };
    expect(prorate(730_001, leap, leap.start, leap.end).amountCents).toBe(730_001);
  });
  it("prices the debrief scenario", () => {
    const original = prorate(365_000, term, "2027-07-01", term.end);
    const corrected = prorate(365_000, term, "2027-06-24", term.end);
    expect([original.days, original.amountCents]).toEqual([184, 184_000]);
    expect([corrected.days, corrected.amountCents]).toEqual([191, 191_000]);
  });
  it("keeps charged - returned = earned for every possible cancellation date", () => {
    const charged = prorate(99_999, term, "2027-03-03", term.end).amountCents;
    for (let i = 0; i <= 365; i++) {
      const date = new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10);
      const calc = cancelCoverage(
        { annualCents: 99_999, effectiveFrom: "2027-03-03", chargedCents: charged },
        term,
        date,
      );
      expect(charged - calc.returnCents).toBe(calc.earned.amountCents);
      expect(calc.returnCents).toBeGreaterThanOrEqual(0);
    }
  });
  it("enforces the term", () => {
    expect(() => validateCoverageDate(term, "2026-12-31")).toThrow();
    expect(() => validateCoverageDate(term, "2028-01-01")).toThrow();
    expect(() => validateCoverageDate(term, "2027-01-01")).not.toThrow();
    expect(() => validateTerm({ start: "2027-01-01", end: "2028-01-02" })).toThrow();
  });
  it("applies the minimum premium and limit factor", () => {
    const base = { businessClass: "restaurant", annualRevenueCents: 146_000_000 } as const;
    expect(rateGeneralLiability({ ...base, limit: "1m-2m" })).toBe(730_000);
    expect(rateGeneralLiability({ ...base, limit: "2m-4m" })).toBe(876_000);
    expect(rateGeneralLiability({ ...base, annualRevenueCents: 100, limit: "1m-2m" })).toBe(50_000);
  });
});
