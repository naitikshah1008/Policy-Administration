import { randomInt } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { businessToday, formatDate } from "../domain/dates";
import { formatCents } from "../domain/money";
import {
  ADD_ON_COVERAGES,
  type AddOnCode,
  cancelCoverage,
  coverEnds,
  LIMITS,
  type LimitOption,
  prorate,
  RuleError,
  type Term,
  validateCancellationDate,
  validateCoverageDate,
  validateRemovalDate,
  validateTerm,
} from "../domain/premium";
import type { Db } from "./db";
import { currentCharge, postJournal, receivableBalance } from "./ledger";
import { queueNotice } from "./notices";
import { allocateRefund } from "./refunds";
import { coverages, coverageVersions, policies, policyActions } from "./schema";

export type Actor = { name: string };

async function lockPolicy(tx: Db, policyId: string) {
  const [policy] = await tx.select().from(policies).where(eq(policies.id, policyId)).for("update");
  if (!policy) throw new RuleError("Policy not found.");
  const term: Term = { start: policy.startDate, end: policy.endDate };
  return { policy, term };
}

async function lockActivePolicy(tx: Db, policyId: string) {
  const locked = await lockPolicy(tx, policyId);
  if (locked.policy.cancelledEffective) throw new RuleError("This policy is already cancelled.");
  return locked;
}

function requireAnnual(cents: number) {
  if (!Number.isSafeInteger(cents) || cents <= 0) {
    throw new RuleError("Annual premium must be more than $0.");
  }
}

async function recordAction(tx: Db, values: typeof policyActions.$inferInsert): Promise<string> {
  const [row] = await tx.insert(policyActions).values(values).returning({ id: policyActions.id });
  if (!row) throw new Error("Action was not written");
  return row.id;
}

/** What our records now say about when a coverage starts and ends. */
async function latestVersion(tx: Db, coverageId: string) {
  const [latest] = await tx
    .select()
    .from(coverageVersions)
    .where(eq(coverageVersions.coverageId, coverageId))
    .orderBy(desc(coverageVersions.version))
    .limit(1);
  if (!latest) throw new Error("Coverage has no version");
  return latest;
}

async function balanceSentence(tx: Db, policyId: string): Promise<string> {
  const balance = await receivableBalance(tx, policyId);
  if (balance > 0) return `Your balance due is ${formatCents(balance)}.`;
  if (balance < 0) return `You have a credit of ${formatCents(-balance)}.`;
  return "You have nothing to pay.";
}

export async function issuePolicy(
  db: Db,
  actor: Actor,
  input: {
    customerId: string;
    limit: LimitOption;
    startDate: string;
    endDate: string;
    annualCents: number;
    /** Chosen by the form and used as the policy's id, so a repeated request finds the first one. */
    requestId?: string;
  },
  now = new Date(),
): Promise<string> {
  const term = { start: input.startDate, end: input.endDate };
  validateTerm(term);
  requireAnnual(input.annualCents);
  return db.transaction(async (tx) => {
    const [policy] = await tx
      .insert(policies)
      .values({
        id: input.requestId,
        number: `GL-${randomInt(1_000_000, 10_000_000)}`,
        customerId: input.customerId,
        limitLabel: LIMITS[input.limit].label,
        startDate: term.start,
        endDate: term.end,
        createdAt: now,
      })
      .onConflictDoNothing({ target: policies.id })
      .returning();
    if (!policy) return repeatedIssue(tx, input);
    const actionId = await recordAction(tx, {
      policyId: policy.id,
      type: "issued",
      summary: `Policy issued with general liability cover, ${LIMITS[input.limit].label}`,
      effectiveDate: term.start,
      actorName: actor.name,
      recordedAt: now,
    });
    const calc = await addCoverageRows(tx, {
      policyId: policy.id,
      actionId,
      code: "general-liability",
      name: "General liability",
      annualCents: input.annualCents,
      term,
      effectiveFrom: term.start,
      now,
    });
    await queueNotice(tx, {
      policyId: policy.id,
      actionId,
      event: "issued",
      body: `Your policy is in place. It includes general liability and runs from ${formatDate(term.start)} to ${formatDate(term.end)}. The premium for this term is ${formatCents(calc.amountCents)}. ${await balanceSentence(tx, policy.id)}`,
      now,
    });
    return policy.id;
  });
}

/** The same request arrived again. Hand back the policy it already created. */
async function repeatedIssue(
  tx: Db,
  input: {
    requestId?: string;
    customerId: string;
    startDate: string;
    endDate: string;
    annualCents: number;
  },
): Promise<string> {
  const [first] = await tx
    .select({ policy: policies, annualCents: coverages.annualCents })
    .from(policies)
    .innerJoin(coverages, eq(coverages.policyId, policies.id))
    .where(and(eq(policies.id, input.requestId ?? ""), eq(coverages.code, "general-liability")));
  const same =
    first?.policy.customerId === input.customerId &&
    first.policy.startDate === input.startDate &&
    first.policy.endDate === input.endDate &&
    first.annualCents === input.annualCents;
  if (!same) {
    throw new RuleError("This form already issued a policy. Reload the page to issue another.");
  }
  return first.policy.id;
}

async function addCoverageRows(
  tx: Db,
  input: {
    policyId: string;
    actionId: string;
    code: string;
    name: string;
    annualCents: number;
    term: Term;
    effectiveFrom: string;
    now: Date;
  },
) {
  const { policyId, actionId, code, name, annualCents, term, effectiveFrom, now } = input;
  const [coverage] = await tx
    .insert(coverages)
    .values({ policyId, code, name, annualCents })
    .returning();
  if (!coverage) throw new Error("Coverage was not written");
  await tx
    .insert(coverageVersions)
    .values({ coverageId: coverage.id, version: 1, effectiveFrom, actionId, recordedAt: now });
  const calc = prorate(annualCents, term, effectiveFrom, term.end);
  await postJournal(tx, {
    policyId,
    actionId,
    coverageId: coverage.id,
    kind: "charge",
    description: `${name} premium`,
    effectiveDate: effectiveFrom,
    postedAt: now,
    calc,
    sourceKey: `charge:${actionId}:${coverage.id}`,
    debit: "policyholder_receivable",
    credit: "written_premium",
    amountCents: calc.amountCents,
  });
  return calc;
}

export async function addCoverage(
  db: Db,
  actor: Actor,
  input: { policyId: string; code: AddOnCode; annualCents: number; effectiveFrom: string },
  now = new Date(),
): Promise<void> {
  requireAnnual(input.annualCents);
  await db.transaction(async (tx) => {
    const { policy, term } = await lockActivePolicy(tx, input.policyId);
    validateCoverageDate(term, input.effectiveFrom);
    const existing = await tx
      .select({ code: coverages.code })
      .from(coverages)
      .where(eq(coverages.policyId, policy.id));
    if (existing.some((c) => c.code === input.code)) {
      throw new RuleError(
        "That coverage is on this policy, or was removed from it, and cannot be added again.",
      );
    }
    const name = ADD_ON_COVERAGES[input.code].label;
    const actionId = await recordAction(tx, {
      policyId: policy.id,
      type: "coverage_added",
      summary: `${name} added from ${formatDate(input.effectiveFrom)}`,
      effectiveDate: input.effectiveFrom,
      actorName: actor.name,
      recordedAt: now,
    });
    const calc = await addCoverageRows(tx, {
      ...input,
      policyId: policy.id,
      actionId,
      name,
      term,
      now,
    });
    await queueNotice(tx, {
      policyId: policy.id,
      actionId,
      event: `${name.toLowerCase()} added`,
      body: `We've added ${name.toLowerCase()} to your policy from ${formatDate(input.effectiveFrom)}. It costs ${formatCents(calc.amountCents)} for the ${calc.days} days to the end of your policy. ${await balanceSentence(tx, policy.id)}`,
      now,
    });
  });
}

/**
 * Corrects when a coverage began. The original charge is reversed in full and
 * charged again from the right date, so both stay on the statement.
 */
export async function correctCoverageDate(
  db: Db,
  actor: Actor,
  input: { policyId: string; coverageId: string; effectiveFrom: string; reason: string },
  now = new Date(),
): Promise<void> {
  const reason = input.reason.trim();
  if (!reason) throw new RuleError("Give a reason for the correction.");
  await db.transaction(async (tx) => {
    const { policy, term } = await lockActivePolicy(tx, input.policyId);
    validateCoverageDate(term, input.effectiveFrom);
    const [coverage] = await tx.select().from(coverages).where(eq(coverages.id, input.coverageId));
    if (!coverage || coverage.policyId !== policy.id) throw new RuleError("Coverage not found.");
    if (coverage.code === "general-liability") {
      throw new RuleError("General liability always begins on the policy start date.");
    }
    const latest = await latestVersion(tx, coverage.id);
    if (latest.effectiveTo) throw new RuleError("This coverage has been removed.");
    if (latest.effectiveFrom === input.effectiveFrom) {
      throw new RuleError("That is already the recorded date.");
    }

    const original = await currentCharge(tx, coverage.id);
    const calc = prorate(coverage.annualCents, term, input.effectiveFrom, term.end);
    const actionId = await recordAction(tx, {
      policyId: policy.id,
      type: "date_corrected",
      summary: `${coverage.name} start date corrected from ${formatDate(latest.effectiveFrom)} to ${formatDate(input.effectiveFrom)}`,
      reason,
      effectiveDate: input.effectiveFrom,
      actorName: actor.name,
      recordedAt: now,
    });
    await tx.insert(coverageVersions).values({
      coverageId: coverage.id,
      version: latest.version + 1,
      effectiveFrom: input.effectiveFrom,
      actionId,
      recordedAt: now,
    });
    const shared = { policyId: policy.id, actionId, coverageId: coverage.id, postedAt: now };
    await postJournal(tx, {
      ...shared,
      kind: "reversal",
      description: `${coverage.name} premium reversed (recorded from ${formatDate(original.effectiveDate)})`,
      effectiveDate: original.effectiveDate,
      reversesId: original.id,
      calc: original.calc,
      sourceKey: `reversal:${original.id}`,
      debit: "written_premium",
      credit: "policyholder_receivable",
      amountCents: original.calc.amountCents,
    });
    await postJournal(tx, {
      ...shared,
      kind: "corrected_charge",
      description: `${coverage.name} premium, corrected`,
      effectiveDate: input.effectiveFrom,
      calc,
      sourceKey: `charge:${actionId}:${coverage.id}`,
      debit: "policyholder_receivable",
      credit: "written_premium",
      amountCents: calc.amountCents,
    });
    const change = calc.amountCents - original.calc.amountCents;
    await queueNotice(tx, {
      policyId: policy.id,
      actionId,
      event: "start date corrected",
      body: `We've corrected the start date of your ${coverage.name.toLowerCase()} coverage. The correct date is ${formatDate(input.effectiveFrom)}, not ${formatDate(latest.effectiveFrom)}. Your premium changes from ${formatCents(original.calc.amountCents)} to ${formatCents(calc.amountCents)}, ${change >= 0 ? "an increase" : "a decrease"} of ${formatCents(Math.abs(change))}. ${await balanceSentence(tx, policy.id)}`,
      now,
    });
  });
}

/**
 * Ends one added coverage while the policy carries on. The customer pays for the days
 * covered. The rest becomes a credit, which waits for the broker like any other.
 */
export async function removeCoverage(
  db: Db,
  actor: Actor,
  input: { policyId: string; coverageId: string; effectiveDate: string; reason: string },
  now = new Date(),
): Promise<void> {
  const reason = input.reason.trim();
  if (!reason) throw new RuleError("Give a reason for removing the coverage.");
  await db.transaction(async (tx) => {
    const { policy, term } = await lockActivePolicy(tx, input.policyId);
    const [coverage] = await tx.select().from(coverages).where(eq(coverages.id, input.coverageId));
    if (!coverage || coverage.policyId !== policy.id) throw new RuleError("Coverage not found.");
    if (coverage.code === "general-liability") {
      throw new RuleError("General liability is the policy itself. Cancel the policy instead.");
    }
    const latest = await latestVersion(tx, coverage.id);
    if (latest.effectiveTo) throw new RuleError("This coverage has already been removed.");
    validateRemovalDate(term, latest.effectiveFrom, input.effectiveDate);

    const charge = await currentCharge(tx, coverage.id);
    const calc = cancelCoverage(
      {
        annualCents: coverage.annualCents,
        effectiveFrom: latest.effectiveFrom,
        chargedCents: charge.calc.amountCents,
      },
      term,
      input.effectiveDate,
    );
    const actionId = await recordAction(tx, {
      policyId: policy.id,
      type: "coverage_removed",
      summary: `${coverage.name} removed from ${formatDate(input.effectiveDate)}`,
      reason,
      effectiveDate: input.effectiveDate,
      actorName: actor.name,
      recordedAt: now,
    });
    await tx.insert(coverageVersions).values({
      coverageId: coverage.id,
      version: latest.version + 1,
      effectiveFrom: latest.effectiveFrom,
      effectiveTo: input.effectiveDate,
      actionId,
      recordedAt: now,
    });
    await postJournal(tx, {
      policyId: policy.id,
      actionId,
      coverageId: coverage.id,
      kind: "cancellation_credit",
      description: `${coverage.name} unused premium returned`,
      effectiveDate: input.effectiveDate,
      postedAt: now,
      calc,
      sourceKey: `remove:${coverage.id}`,
      debit: "written_premium",
      credit: "policyholder_receivable",
      amountCents: calc.returnCents,
    });
    await queueNotice(tx, {
      policyId: policy.id,
      actionId,
      event: `${coverage.name.toLowerCase()} removed`,
      body: `Your ${coverage.name.toLowerCase()} coverage ends on ${formatDate(input.effectiveDate)}. The rest of your policy stays in place. The premium for the days you won't use is ${formatCents(calc.returnCents)}, and we've taken it off your account. ${await balanceSentence(tx, policy.id)}`,
      now,
    });
  });
}

/** Cancels pro rata and refunds whatever has been paid beyond the earned premium. */
export async function cancelPolicy(
  db: Db,
  actor: Actor,
  input: { policyId: string; effectiveDate: string; reason: string },
  now = new Date(),
): Promise<void> {
  const reason = input.reason.trim();
  if (!reason) throw new RuleError("Give a reason for the cancellation.");
  await db.transaction(async (tx) => {
    const { policy, term } = await lockActivePolicy(tx, input.policyId);
    validateCancellationDate(term, input.effectiveDate);
    const actionId = await recordAction(tx, {
      policyId: policy.id,
      type: "cancelled",
      summary: `Policy cancelled from ${formatDate(input.effectiveDate)}`,
      reason,
      effectiveDate: input.effectiveDate,
      actorName: actor.name,
      recordedAt: now,
    });
    const rows = await tx.select().from(coverages).where(eq(coverages.policyId, policy.id));
    let returned = 0;
    for (const coverage of rows) {
      // A removed coverage has already had its unused premium returned, so start from what is left.
      const { effectiveFrom, effectiveTo } = await latestVersion(tx, coverage.id);
      const chargedTo = coverEnds(term, null, effectiveTo);
      const calc = cancelCoverage(
        {
          annualCents: coverage.annualCents,
          effectiveFrom,
          chargedCents: prorate(coverage.annualCents, term, effectiveFrom, chargedTo).amountCents,
        },
        term,
        coverEnds(term, input.effectiveDate, effectiveTo),
      );
      if (calc.returnCents === 0) continue;
      returned += calc.returnCents;
      await postJournal(tx, {
        policyId: policy.id,
        actionId,
        coverageId: coverage.id,
        kind: "cancellation_credit",
        description: `${coverage.name} unused premium returned`,
        effectiveDate: input.effectiveDate,
        postedAt: now,
        calc,
        sourceKey: `cancel:${actionId}:${coverage.id}`,
        debit: "written_premium",
        credit: "policyholder_receivable",
        amountCents: calc.returnCents,
      });
    }
    await tx
      .update(policies)
      .set({ cancelledEffective: input.effectiveDate })
      .where(eq(policies.id, policy.id));
    const refunded = await allocateRefund(tx, { policyId: policy.id, actionId, now });
    await queueNotice(tx, {
      policyId: policy.id,
      actionId,
      event: "cancelled",
      body: `Your policy is cancelled and your cover ends on ${formatDate(input.effectiveDate)}. The premium for the days you won't use is ${formatCents(returned)}, and we've taken it off your account. ${refunded > 0 ? `We are refunding ${formatCents(refunded)} to your original payment method.` : await balanceSentence(tx, policy.id)}`,
      now,
    });
  });
}

/** Pays out a credit left on the account, for example after a later start date. */
export async function refundCredit(
  db: Db,
  actor: Actor,
  policyId: string,
  now = new Date(),
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockPolicy(tx, policyId);
    const credit = -(await receivableBalance(tx, policyId));
    if (credit <= 0) throw new RuleError("There is no credit to refund.");
    const actionId = await recordAction(tx, {
      policyId,
      type: "credit_refunded",
      summary: `Account credit of ${formatCents(credit)} refunded`,
      effectiveDate: businessToday(now),
      actorName: actor.name,
      recordedAt: now,
    });
    await allocateRefund(tx, { policyId, actionId, now });
    await queueNotice(tx, {
      policyId,
      actionId,
      event: "refund on its way",
      body: `We are refunding your credit of ${formatCents(credit)} to your original payment method.`,
      now,
    });
  });
}
