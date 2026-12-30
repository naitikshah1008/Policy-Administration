import { coverEnds, prorate, type Term } from "./premium";

type Coverage = {
  id: string;
  name: string;
  annualCents: number;
  effectiveFrom: string;
  removedFrom?: string | null;
};

/**
 * Splits the premium charged into the part already used and the part still to come.
 * It uses the cancellation sums, so "not yet earned" is what cancelling today would return.
 */
export function earnedPremium(
  policy: { term: Term; cancelledEffective: string | null; coverages: Coverage[] },
  today: string,
) {
  const lines = policy.coverages.map((c) => {
    const endsOn = coverEnds(policy.term, policy.cancelledEffective, c.removedFrom);
    const upTo = today < endsOn ? today : endsOn;
    const charged = prorate(c.annualCents, policy.term, c.effectiveFrom, endsOn);
    const earned = prorate(c.annualCents, policy.term, c.effectiveFrom, upTo);
    return {
      id: c.id,
      name: c.name,
      days: earned.days,
      totalDays: charged.days,
      chargedCents: charged.amountCents,
      earnedCents: earned.amountCents,
      unearnedCents: charged.amountCents - earned.amountCents,
    };
  });
  const total = (key: "chargedCents" | "earnedCents" | "unearnedCents") =>
    lines.reduce((sum, line) => sum + line[key], 0);
  return {
    lines,
    chargedCents: total("chargedCents"),
    earnedCents: total("earnedCents"),
    unearnedCents: total("unearnedCents"),
  };
}
