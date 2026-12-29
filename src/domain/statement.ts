type Entry = { kind: string; actionId: string | null; amountCents: number; balanceCents: number };

export type StatementRow<T> =
  { type: "entry"; entry: T } | { type: "correction"; reversal: T; charge: T; netCents: number };

/**
 * A correction is two ledger entries: the old charge reversed and the new one made.
 * The statement shows them as one row with the net effect. The ledger is unchanged.
 */
export function groupCorrections<T extends Entry>(entries: T[]): StatementRow<T>[] {
  const rows: StatementRow<T>[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const next = entries[i + 1];
    if (!entry) continue;
    if (
      entry.kind === "reversal" &&
      next?.kind === "corrected_charge" &&
      next.actionId === entry.actionId
    ) {
      rows.push({
        type: "correction",
        reversal: entry,
        charge: next,
        netCents: entry.amountCents + next.amountCents,
      });
      i++;
    } else {
      rows.push({ type: "entry", entry });
    }
  }
  return rows;
}
