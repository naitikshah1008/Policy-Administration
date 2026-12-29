import { formatCents } from "./money";

type Kind = "payment" | "refund";
/** Whether money has moved, is on its way, or did not move. */
export type MoneyState = "moved" | "waiting" | "none";

export type AppRecord = {
  kind: Kind;
  id: string;
  policyId: string;
  stripeId: string | null;
  state: MoneyState;
  amountCents: number;
  /** What the ledger's cash account says moved, read from the entries themselves. */
  ledgerCents: number;
  createdAt: Date;
};

export type StripeRecord = {
  kind: Kind;
  stripeId: string;
  /** The ids we attached when we created it. */
  recordId: string | null;
  policyId: string | null;
  state: MoneyState;
  amountCents: number;
  createdAt: Date;
};

export type CheckResult = {
  kind: Kind;
  policyId: string;
  stripeId: string | null;
  appCents: number;
  stripeCents: number;
  outcome: "match" | "waiting" | "mismatch";
  note: string;
  /** True when Stripe has a result we have not recorded, which we can safely apply. */
  canUpdate: boolean;
  /** When Stripe created it, or when we did if Stripe does not have it. */
  createdAt: Date;
};

/**
 * Compares both ways: everything we recorded must be in Stripe, and everything in Stripe
 * for one of our policies must be recorded here. Stripe is only read, never changed.
 */
export function reconcile(app: AppRecord[], stripe: StripeRecord[], policyIds: Set<string>) {
  const results: CheckResult[] = [];
  const used = new Set<StripeRecord>();
  let elsewhere = 0;

  for (const record of app) {
    const found = stripe.find(
      (s) =>
        s.kind === record.kind &&
        (s.stripeId === record.stripeId || (s.recordId !== null && s.recordId === record.id)),
    );
    if (found) used.add(found);
    const theirs = found?.state ?? "none";
    // Declined and abandoned payments moved nothing on either side.
    if (record.state === "none" && theirs === "none" && record.ledgerCents === 0) continue;

    // Until both sides are waiting on the same thing, only money that has moved counts.
    const bothWaiting = record.state === "waiting" && theirs === "waiting";
    const appCents = bothWaiting ? record.amountCents : record.ledgerCents;
    const stripeCents = bothWaiting || theirs === "moved" ? (found?.amountCents ?? 0) : 0;
    const verdict = (outcome: CheckResult["outcome"], note: string, canUpdate = false) =>
      results.push({
        kind: record.kind,
        policyId: record.policyId,
        stripeId: found?.stripeId ?? record.stripeId,
        appCents,
        stripeCents,
        outcome,
        note,
        canUpdate,
        createdAt: found?.createdAt ?? record.createdAt,
      });

    if (!found) verdict("mismatch", "The app has this, but Stripe does not");
    else if (theirs === "none") verdict("mismatch", "Stripe says this did not go through");
    else if (found.amountCents !== record.amountCents) {
      const gap = formatCents(Math.abs(found.amountCents - record.amountCents));
      verdict("mismatch", `The amounts differ by ${gap}`);
    } else if (theirs === "moved" && record.state !== "moved") {
      verdict("mismatch", "Stripe has completed this, but the app has not recorded it", true);
    } else if (theirs === "waiting" && record.state !== "waiting") {
      verdict("mismatch", "Stripe is still waiting on this");
    } else if (theirs === "waiting") verdict("waiting", "Both are waiting for the bank");
    else if (record.ledgerCents !== found.amountCents) {
      verdict("mismatch", "The ledger entries do not add up to this amount");
    } else verdict("match", "Matches");
  }

  for (const s of stripe) {
    if (used.has(s) || s.state === "none") continue;
    // The same sandbox also holds other copies of the app, and data from before a reset.
    if (!s.policyId || !policyIds.has(s.policyId)) {
      elsewhere++;
      continue;
    }
    results.push({
      kind: s.kind,
      policyId: s.policyId,
      stripeId: s.stripeId,
      appCents: 0,
      stripeCents: s.amountCents,
      outcome: "mismatch",
      note: "Stripe has this, but the app does not",
      canUpdate: false,
      createdAt: s.createdAt,
    });
  }

  const total = (kind: Kind, side: "appCents" | "stripeCents") =>
    results
      .filter((r) => r.kind === kind && r.outcome !== "waiting")
      .reduce((sum, r) => sum + r[side], 0);
  // Newest first, but anything that needs attention stays above the rest.
  const isProblem = (r: CheckResult) => Number(r.outcome === "mismatch");
  return {
    results: results.sort(
      (a, b) => isProblem(b) - isProblem(a) || b.createdAt.getTime() - a.createdAt.getTime(),
    ),
    mismatches: results.filter((r) => r.outcome === "mismatch").length,
    waiting: results.filter((r) => r.outcome === "waiting").length,
    elsewhere,
    app: { received: total("payment", "appCents"), refunded: total("refund", "appCents") },
    stripe: { received: total("payment", "stripeCents"), refunded: total("refund", "stripeCents") },
  };
}
