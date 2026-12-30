import { addYear, daysBetween, isIsoDate } from "./dates";
import { mulDivRound } from "./money";

/** Stored beside every charge, so any amount can be explained later from its own inputs. */
export type ProrataCalc = {
  kind: "prorata";
  annualCents: number;
  from: string;
  to: string;
  days: number;
  yearDays: number;
  amountCents: number;
};

export type CancellationCalc = {
  kind: "cancellation";
  chargedCents: number;
  earned: ProrataCalc;
  returnCents: number;
};

export type Calc = ProrataCalc | CancellationCalc;

export type Term = { start: string; end: string };

export class RuleError extends Error {}

export function validateTerm(term: Term): void {
  if (!isIsoDate(term.start) || !isIsoDate(term.end))
    throw new RuleError("Enter valid policy dates.");
  if (daysBetween(term.start, term.end) < 1)
    throw new RuleError("The end date must be after the start date.");
  if (term.end > addYear(term.start))
    throw new RuleError("A policy term cannot be longer than 12 months.");
}

/**
 * premium = annual premium x days covered / days in the policy year.
 * The policy year runs from the start date to its anniversary, so a full
 * 12-month term always costs exactly the annual premium, leap year or not.
 */
export function prorate(annualCents: number, term: Term, from: string, to: string): ProrataCalc {
  const yearDays = daysBetween(term.start, addYear(term.start));
  const days = Math.max(0, daysBetween(from, to));
  return {
    kind: "prorata",
    annualCents,
    from,
    to,
    days,
    yearDays,
    amountCents: mulDivRound(annualCents, days, yearDays),
  };
}

export function validateCoverageDate(term: Term, effective: string): void {
  if (!isIsoDate(effective)) throw new RuleError("Enter a valid effective date.");
  if (effective < term.start)
    throw new RuleError("Coverage cannot begin before the policy starts.");
  if (effective >= term.end) throw new RuleError("Coverage must begin before the policy ends.");
}

export function validateRemovalDate(term: Term, effectiveFrom: string, date: string): void {
  if (!isIsoDate(date)) throw new RuleError("Enter a valid end date.");
  if (date < effectiveFrom) throw new RuleError("Coverage cannot end before it begins.");
  if (date >= term.end)
    throw new RuleError("Coverage already ends with the policy. Choose an earlier date.");
}

/** The first day without cover: end of term, cancellation or removal, whichever comes first. */
export function coverEnds(
  term: Term,
  cancelledFrom: string | null | undefined,
  removedFrom: string | null | undefined,
): string {
  let end = term.end;
  if (cancelledFrom && cancelledFrom < end) end = cancelledFrom;
  if (removedFrom && removedFrom < end) end = removedFrom;
  return end;
}

export function validateCancellationDate(term: Term, effective: string): void {
  if (!isIsoDate(effective)) throw new RuleError("Enter a valid cancellation date.");
  if (effective < term.start || effective > term.end) {
    throw new RuleError("The cancellation date must fall within the policy term.");
  }
}

/**
 * Used when a policy is cancelled or one coverage is removed: pro rata, no penalty.
 * We keep the premium for days already covered and return the rest. Working from earned premium (not the return)
 * guarantees charged - returned = earned to the cent.
 */
export function cancelCoverage(
  coverage: { annualCents: number; effectiveFrom: string; chargedCents: number },
  term: Term,
  endDate: string,
): CancellationCalc {
  const earned = prorate(coverage.annualCents, term, coverage.effectiveFrom, endDate);
  return {
    kind: "cancellation",
    chargedCents: coverage.chargedCents,
    earned,
    returnCents: coverage.chargedCents - earned.amountCents,
  };
}

// --- Rating -----------------------------------------------------------------
// Illustrative rates only. See the README for the assumptions.

export const BUSINESS_CLASSES = {
  office: { label: "Office / professional", ratePerThousandCents: 125 },
  retail: { label: "Retail store", ratePerThousandCents: 310 },
  restaurant: { label: "Restaurant", ratePerThousandCents: 500 },
  contractor: { label: "Contractor", ratePerThousandCents: 780 },
} as const;
export type BusinessClass = keyof typeof BUSINESS_CLASSES;

export const LIMITS = {
  "1m-2m": { label: "$1M per occurrence / $2M aggregate", factorPct: 100 },
  "2m-4m": { label: "$2M per occurrence / $4M aggregate", factorPct: 120 },
} as const;
export type LimitOption = keyof typeof LIMITS;

export const MINIMUM_ANNUAL_CENTS = 50_000;

export function rateGeneralLiability(input: {
  businessClass: BusinessClass;
  annualRevenueCents: number;
  limit: LimitOption;
}): number {
  const rate = BUSINESS_CLASSES[input.businessClass].ratePerThousandCents;
  const factor = LIMITS[input.limit].factorPct;
  return Math.max(
    MINIMUM_ANNUAL_CENTS,
    mulDivRound(input.annualRevenueCents, rate * factor, 1000 * 100 * 100),
  );
}

export const ADD_ON_COVERAGES = {
  liquor: { label: "Liquor liability", annualCents: 365_000 },
  "hired-auto": { label: "Hired and non-owned auto", annualCents: 146_000 },
  "rented-premises": { label: "Damage to rented premises, higher limit", annualCents: 54_750 },
  "employee-benefits": { label: "Employee benefits liability", annualCents: 29_200 },
} as const;
export type AddOnCode = keyof typeof ADD_ON_COVERAGES;
