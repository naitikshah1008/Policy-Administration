import { businessToday } from "./dates";
import { coverEnds, prorate, type Term } from "./premium";

type History = {
  term: Term;
  coverages: {
    id: string;
    name: string;
    annualCents: number;
    versions: { effectiveFrom: string; effectiveTo?: string | null; recordedAt: Date }[];
  }[];
  statement: { kind: string; amountCents: number; postedAt: Date }[];
  actions: { type: string; effectiveDate: string; recordedAt: Date }[];
};

/**
 * What our records said at the end of a given day. This filters on when each thing was
 * recorded, never on when it took effect, so a mistake shows up as we saw it at the time.
 */
export function knownOn(history: History, date: string) {
  const byThen = (recorded: Date) => businessToday(recorded) <= date;
  const statement = history.statement.filter((line) => byThen(line.postedAt));
  const total = (...kinds: string[]) =>
    statement.filter((l) => kinds.includes(l.kind)).reduce((sum, l) => sum + l.amountCents, 0);
  const cancelledFrom =
    history.actions.find((a) => a.type === "cancelled" && byThen(a.recordedAt))?.effectiveDate ??
    null;
  return {
    coverages: history.coverages.flatMap((coverage) => {
      const known = coverage.versions.filter((v) => byThen(v.recordedAt)).at(-1);
      if (!known) return [];
      const { effectiveFrom } = known;
      const endsOn = coverEnds(history.term, cancelledFrom, known.effectiveTo);
      const { amountCents } = prorate(coverage.annualCents, history.term, effectiveFrom, endsOn);
      return [
        {
          id: coverage.id,
          name: coverage.name,
          effectiveFrom,
          /** Set only when cover stops before the end of the term. */
          endedEarly: endsOn < history.term.end ? endsOn : null,
          premiumCents: amountCents,
        },
      ];
    }),
    cancelledFrom,
    premiumCents: total("charge", "reversal", "corrected_charge", "cancellation_credit"),
    paidCents: 0 - total("payment"),
    refundedCents: total("refund", "refund_failed"),
    balanceCents: statement.reduce((sum, l) => sum + l.amountCents, 0),
  };
}
