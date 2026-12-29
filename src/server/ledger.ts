import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Calc, ProrataCalc } from "../domain/premium";
import type { Db } from "./db";
import { type Account, journals, postings } from "./schema";

type JournalInput = Omit<typeof journals.$inferInsert, "id" | "seq" | "calc"> & {
  calc?: Calc;
  /** Moves this amount from `credit` to `debit`. */
  debit: Account;
  credit: Account;
  amountCents: number;
};

/** The only way money is written. One amount, two sides, always balanced. */
export async function postJournal(tx: Db, input: JournalInput): Promise<string> {
  const { debit, credit, amountCents, ...journal } = input;
  if (!Number.isSafeInteger(amountCents) || amountCents < 0) {
    throw new Error(`Journal amounts must be whole, non-negative cents: ${amountCents}`);
  }
  const [row] = await tx.insert(journals).values(journal).returning({ id: journals.id });
  if (!row) throw new Error("Journal was not written");
  await tx.insert(postings).values([
    { journalId: row.id, account: debit, amountCents },
    { journalId: row.id, account: credit, amountCents: amountCents === 0 ? 0 : -amountCents },
  ]);
  return row.id;
}

/** What the policyholder owes. Negative means we owe them. */
export async function receivableBalance(tx: Db, policyId: string): Promise<number> {
  const [row] = await tx
    .select({ total: sql<string>`coalesce(sum(${postings.amountCents}), 0)` })
    .from(postings)
    .innerJoin(journals, eq(postings.journalId, journals.id))
    .where(and(eq(journals.policyId, policyId), eq(postings.account, "policyholder_receivable")));
  return Number(row?.total ?? 0);
}

/** The charge currently in force for a coverage: the original, or its latest correction. */
export async function currentCharge(
  tx: Db,
  coverageId: string,
): Promise<{ id: string; effectiveDate: string; calc: ProrataCalc }> {
  const [row] = await tx
    .select()
    .from(journals)
    .where(
      and(
        eq(journals.coverageId, coverageId),
        inArray(journals.kind, ["charge", "corrected_charge"]),
      ),
    )
    .orderBy(desc(journals.seq))
    .limit(1);
  if (row?.calc?.kind !== "prorata") throw new Error(`No charge found for coverage ${coverageId}`);
  return { id: row.id, effectiveDate: row.effectiveDate, calc: row.calc };
}
