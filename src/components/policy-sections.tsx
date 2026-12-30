import type { ReactNode } from "react";
import { daysBetween, formatDate } from "@/domain/dates";
import { ACCOUNT_LABELS, LEDGER_STEPS } from "@/domain/ledger-text";
import { formatCents } from "@/domain/money";
import type { ProrataCalc } from "@/domain/premium";
import { groupCorrections } from "@/domain/statement";
import { priceSum } from "@/domain/wording";
import type { PolicyView } from "@/server/queries";
import { Badge, MoneyBadge } from "./ui";

const signed = (cents: number) => (cents > 0 ? `+${formatCents(cents)}` : formatCents(cents));

export function recordedOn(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(date);
}

export function CoverageTable({ view }: { view: PolicyView }) {
  const premiumLabel = view.policy.cancelledEffective
    ? "Premium up to cancellation"
    : view.coverages.some((c) => c.removedFrom)
      ? "Premium while covered"
      : "Premium to end of term";
  return (
    <div className="card overflow-x-auto">
      <table className="stack-table w-full min-w-[36rem] text-left">
        <thead className="border-b border-line text-sm text-muted">
          <tr>
            <th className="px-4 py-2 font-medium">Coverage</th>
            <th className="px-4 py-2 font-medium">In effect</th>
            <th className="px-4 py-2 text-right font-medium">Annual premium</th>
            <th className="px-4 py-2 text-right font-medium">{premiumLabel}</th>
          </tr>
        </thead>
        <tbody>
          {view.coverages.map((c) => {
            const end = c.endsOn;
            // Only versions whose start date was corrected. A removal keeps the same start date.
            const previous = c.versions.filter((v, i) => {
              const next = c.versions[i + 1];
              return next && next.effectiveFrom !== v.effectiveFrom;
            });
            return (
              <tr key={c.id} className="border-b border-line align-top last:border-0">
                <td className="px-4 py-3">
                  <div className="font-medium">{c.name}</div>
                  {c.code === "general-liability" && (
                    <div className="text-sm text-muted">{view.policy.limitLabel}</div>
                  )}
                </td>
                <td data-label="In effect" className="px-4 py-3">
                  <div>
                    {c.effectiveFrom >= end ? (
                      "Never took effect"
                    ) : (
                      <>
                        {formatDate(c.effectiveFrom)} to {formatDate(end)}
                      </>
                    )}
                    {c.removedFrom === end && (
                      <div className="text-sm text-muted">Removed, ended early</div>
                    )}
                    {previous.map((v) => (
                      <div key={v.id} className="text-sm text-muted">
                        <s>From {formatDate(v.effectiveFrom)}</s>, corrected
                      </div>
                    ))}
                  </div>
                </td>
                <td data-label="Annual premium" className="money px-4 py-3 text-right">
                  {formatCents(c.annualCents)}
                </td>
                <td data-label={premiumLabel} className="money px-4 py-3 text-right">
                  {formatCents(c.premiumCents)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ProrataMath({ calc }: { calc: ProrataCalc }) {
  return (
    <>
      <p className="money whitespace-normal font-medium">{priceSum(calc)}</p>
      <p className="text-muted">
        {calc.days} days, counted from {formatDate(calc.from)} up to {formatDate(calc.to)}.
      </p>
    </>
  );
}

type Line = PolicyView["statement"][number];

function Cause({ line }: { line: Line }) {
  if (!line.action) return null;
  return (
    <p>
      {line.action.summary}. Recorded {recordedOn(line.action.recordedAt)} by{" "}
      {line.action.actorName}.
      {line.action.reason && <span className="block text-muted">Reason: {line.action.reason}</span>}
    </p>
  );
}

/** Each event as its own step. Debits are stored as positive amounts, credits as negative. */
function LedgerSteps({ entries }: { entries: Pick<Line, "id" | "kind" | "postings">[] }) {
  return (
    <div className="max-w-md">
      <h4 className="text-muted">Ledger entries</h4>
      <ol className="mt-2 space-y-4">
        {entries.map((entry, index) => {
          const { title, meaning } = LEDGER_STEPS[entry.kind];
          return (
            <li key={entry.id}>
              <p className="font-medium">
                {entries.length > 1 && `${index + 1}. `}
                {title}
              </p>
              <p className="text-muted">{meaning}</p>
              <table className="mt-1 w-full">
                <thead className="text-muted">
                  <tr>
                    <th className="py-0.5 text-left font-normal">Account</th>
                    <th className="w-24 py-0.5 text-right font-normal">Debit</th>
                    <th className="w-24 py-0.5 text-right font-normal">Credit</th>
                  </tr>
                </thead>
                <tbody>
                  {entry.postings
                    .toSorted((a, b) => b.amountCents - a.amountCents)
                    .map((p) => (
                      <tr key={p.id} className="border-t border-line">
                        <td className="py-0.5">{ACCOUNT_LABELS[p.account]}</td>
                        <td className="money py-0.5 text-right">
                          {p.amountCents > 0 && formatCents(p.amountCents)}
                        </td>
                        <td className="money py-0.5 text-right">
                          {p.amountCents < 0 && formatCents(-p.amountCents)}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function CorrectionExplanation({
  reversal,
  charge,
  netCents,
  broker,
}: {
  reversal: Line;
  charge: Line;
  netCents: number;
  broker: boolean;
}) {
  const before = reversal.calc?.kind === "prorata" ? reversal.calc : null;
  const after = charge.calc?.kind === "prorata" ? charge.calc : null;
  if (!before || !after) return null;
  const extraDays = after.days - before.days;
  const parts = [
    { label: "Earlier charge taken off", line: reversal, calc: before },
    { label: "Charged from the correct date", line: charge, calc: after },
  ];
  return (
    <div className="grid gap-6 border-t border-line bg-paper px-4 py-4 text-sm md:grid-cols-2">
      <div>
        <h3 className="mb-3 font-semibold">Where this amount comes from</h3>
        <dl className="space-y-3">
          {parts.map(({ label, line, calc }) => (
            <div key={line.id} className="flex justify-between gap-4">
              <dt>
                {label}
                <span className="block text-muted">
                  {formatDate(calc.from)} to {formatDate(calc.to)}
                </span>
                <span className="block text-muted">{priceSum(calc)} </span>
              </dt>
              <dd className="money">{signed(line.amountCents)}</dd>
            </div>
          ))}
          <div className="flex justify-between gap-4 border-t border-line pt-3 font-semibold">
            <dt>
              Difference, {Math.abs(extraDays)} {extraDays > 0 ? "more" : "fewer"}{" "}
              {Math.abs(extraDays) === 1 ? "day" : "days"}
            </dt>
            <dd className="money">{signed(netCents)}</dd>
          </div>
        </dl>
      </div>
      <div className="space-y-3">
        <h3 className="font-semibold">What caused it</h3>
        <Cause line={charge} />
        {broker && <LedgerSteps entries={[reversal, charge]} />}
      </div>
    </div>
  );
}

function Explanation({ line, view, broker }: { line: Line; view: PolicyView; broker: boolean }) {
  const { calc } = line;
  const settled = view.settlements.find((s) => s.refundId && s.refundId === line.refundId);
  const provider = line.payment?.provider === "simulated" ? "Simulated" : "Stripe";
  return (
    <div className="grid gap-6 border-t border-line bg-paper px-4 py-4 text-sm md:grid-cols-2">
      <div className="space-y-3">
        <h3 className="font-semibold">Where this amount comes from</h3>
        {calc?.kind === "prorata" && line.kind !== "reversal" && <ProrataMath calc={calc} />}
        {calc?.kind === "prorata" && line.kind === "reversal" && (
          <>
            <p>This undoes the earlier charge in full.</p>
            <p className="text-muted">Earlier charge: {priceSum(calc)}</p>
          </>
        )}
        {calc?.kind === "cancellation" && (
          <>
            <p>
              {calc.earned.days === 0
                ? "No days were covered before it ended, so nothing was used."
                : `You pay only for the ${calc.earned.days} ${calc.earned.days === 1 ? "day" : "days"} covered: ${priceSum(calc.earned)}`}
            </p>
            <p>
              Charged {formatCents(calc.chargedCents)} − used {formatCents(calc.earned.amountCents)}{" "}
              = <strong>{formatCents(calc.returnCents)}</strong> returned
            </p>
          </>
        )}
        {line.kind === "payment" && <p>The full amount of one confirmed payment.</p>}
        {line.kind === "refund" && (
          <p>
            The credit on the account, returned to the payment it came from.{" "}
            {settled ? `Sent ${recordedOn(settled.postedAt)}.` : "Not yet confirmed as sent."}
          </p>
        )}
        {line.kind === "refund_failed" && (
          <p>The refund did not go through, so the credit is back on the account.</p>
        )}
        {line.refund?.failureMessage && <p className="text-bad">{line.refund.failureMessage}</p>}
      </div>
      <div className="space-y-3">
        <h3 className="font-semibold">What caused it</h3>
        <Cause line={line} />
        {line.payment && (
          <p className="break-all">
            {provider} payment {line.payment.paymentIntentId ?? line.payment.id}
          </p>
        )}
        {line.refund?.providerRefundId && (
          <p className="break-all">
            {provider} refund {line.refund.providerRefundId}
          </p>
        )}
        {broker && <LedgerSteps entries={settled ? [line, settled] : [line]} />}
      </div>
    </div>
  );
}

const GRID =
  "grid grid-cols-[1fr_auto] gap-x-4 px-4 sm:grid-cols-[6.5rem_1fr_7.5rem_7.5rem] sm:items-center";

function Row({
  line,
  title,
  detail,
  amountCents,
  children,
}: {
  line: Line;
  title: string;
  detail: ReactNode;
  amountCents: number;
  children: ReactNode;
}) {
  return (
    <details className="group border-b border-line last:border-0">
      <summary className={`${GRID} cursor-pointer list-none py-3 hover:bg-paper`}>
        <span className="col-span-2 text-sm text-muted sm:col-span-1">
          {recordedOn(line.postedAt)}
        </span>
        <span>
          <span className="font-medium">{title}</span>
          <span className="block text-sm text-muted">
            {detail} ·{" "}
            <span className="underline underline-offset-2 group-open:hidden">Explain</span>
            <span className="hidden underline underline-offset-2 group-open:inline">Hide</span>
          </span>
        </span>
        <span className={`money text-right ${amountCents < 0 ? "text-brand" : ""}`}>
          {signed(amountCents)}
        </span>
        <span className="money hidden text-right font-medium sm:inline">
          {formatCents(line.balanceCents)}
        </span>
      </summary>
      {children}
    </details>
  );
}

/** Both roles see the same lines and the same maths. Brokers also see ledger entries. */
export function Statement({ view, broker = false }: { view: PolicyView; broker?: boolean }) {
  /** When a later correction replaced this charge, if one did. */
  const correctedOn = (line: Line) => {
    const reversal = view.statement.find((l) => l.reversesId === line.id);
    if (!reversal) return "";
    const again = line.kind === "corrected_charge" ? " again" : "";
    return `, corrected${again} ${recordedOn(reversal.postedAt)}`;
  };
  return (
    <div className="card overflow-hidden">
      <div className={`${GRID} hidden border-b border-line py-2 text-sm text-muted sm:grid`}>
        <span>Recorded</span>
        <span>Entry</span>
        <span className="text-right">Amount</span>
        <span className="text-right">Balance</span>
      </div>
      {groupCorrections(view.statement).map((row) => {
        if (row.type === "entry") {
          const line = row.entry;
          return (
            <Row
              key={line.id}
              line={line}
              title={line.description}
              detail={`Effective ${formatDate(line.effectiveDate)}${correctedOn(line)}`}
              amountCents={line.amountCents}
            >
              <Explanation line={line} view={view} broker={broker} />
            </Row>
          );
        }
        const { reversal, charge, netCents } = row;
        const days = daysBetween(charge.effectiveDate, reversal.effectiveDate);
        const name = view.coverages.find((c) => c.id === charge.coverageId)?.name ?? "Coverage";
        return (
          <Row
            key={charge.id}
            line={charge}
            title={`Correction: ${name} began ${Math.abs(days)} ${Math.abs(days) === 1 ? "day" : "days"} ${days > 0 ? "earlier" : "later"}`}
            detail={`${formatCents(-reversal.amountCents)} charge replaced by ${formatCents(charge.amountCents)}${correctedOn(charge)}`}
            amountCents={netCents}
          >
            <CorrectionExplanation {...{ reversal, charge, netCents, broker }} />
          </Row>
        );
      })}
      <div className="flex justify-between gap-4 border-t border-line bg-paper px-4 py-3 font-semibold">
        <span>
          {view.totals.balanceCents > 0
            ? "Balance due"
            : view.totals.balanceCents < 0
              ? "Credit on account"
              : "Balance"}
        </span>
        <span className="money">{formatCents(Math.abs(view.totals.balanceCents))}</span>
      </div>
    </div>
  );
}

export function History({ view }: { view: PolicyView }) {
  return (
    <ol className="card divide-y divide-line">
      {[...view.actions].reverse().map((a) => (
        <li key={a.id} className="flex flex-wrap justify-between gap-x-6 gap-y-1 px-4 py-3">
          <div>
            <div className="font-medium">{a.summary}</div>
            <div className="text-sm text-muted">
              Recorded {recordedOn(a.recordedAt)} by {a.actorName}
              {a.reason && <> · {a.reason}</>}
            </div>
          </div>
          {a.premiumCents !== 0 && <div className="money">{signed(a.premiumCents)} premium</div>}
        </li>
      ))}
    </ol>
  );
}

export function MoneyMovements({ view }: { view: PolicyView }) {
  const rows = [
    ...view.payments.map((p) => ({ ...p, label: "Payment", ref: p.paymentIntentId })),
    ...view.refunds.map((r) => ({ ...r, label: "Refund", ref: r.providerRefundId })),
  ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  if (rows.length === 0) return <p className="text-muted">No payments yet.</p>;
  return (
    <ul className="card divide-y divide-line">
      {rows.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
          <div className="mr-auto">
            <span className="font-medium">{r.label}</span>{" "}
            <span className="text-sm text-muted">{recordedOn(r.createdAt)}</span>
            {r.ref && <div className="break-all text-sm text-muted">{r.ref}</div>}
            {r.failureMessage && <div className="text-sm text-bad">{r.failureMessage}</div>}
          </div>
          <MoneyBadge status={r.status} />
          <span className="money w-28 text-right">{formatCents(r.amountCents)}</span>
        </li>
      ))}
    </ul>
  );
}

const NOTICE_TONE = {
  queued: "plain",
  sent: "wait",
  delivered: "good",
  bounced: "bad",
  failed: "bad",
  simulated: "plain",
} as const;

export function Notices({ view, broker = false }: { view: PolicyView; broker?: boolean }) {
  return (
    <ul className="card divide-y divide-line">
      {view.notices.map((n) => (
        <li key={n.id} className="flex flex-wrap items-start gap-x-4 gap-y-1 px-4 py-3">
          <div className="mr-auto max-w-prose">
            <div className="font-medium">{n.subject}</div>
            <p className="text-sm text-muted">{n.body}</p>
          </div>
          <span className="text-sm text-muted">{recordedOn(n.createdAt)}</span>
          {broker && (
            <Badge tone={NOTICE_TONE[n.status]}>
              {n.status.charAt(0).toUpperCase() + n.status.slice(1)}
            </Badge>
          )}
        </li>
      ))}
    </ul>
  );
}
