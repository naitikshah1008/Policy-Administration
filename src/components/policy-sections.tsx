import { formatDate } from "@/domain/dates";
import { formatCents } from "@/domain/money";
import type { ProrataCalc } from "@/domain/premium";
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
  return (
    <div className="card overflow-x-auto">
      <table className="w-full min-w-[36rem] text-left">
        <thead className="border-b border-line text-sm text-muted">
          <tr>
            <th className="px-4 py-2 font-medium">Coverage</th>
            <th className="px-4 py-2 font-medium">In effect</th>
            <th className="px-4 py-2 text-right font-medium">Annual premium</th>
            <th className="px-4 py-2 text-right font-medium">Premium to end of term</th>
          </tr>
        </thead>
        <tbody>
          {view.coverages.map((c) => {
            const end = view.policy.cancelledEffective ?? view.policy.endDate;
            const previous = c.versions.slice(0, -1);
            return (
              <tr key={c.id} className="border-b border-line align-top last:border-0">
                <td className="px-4 py-3">
                  <div className="font-medium">{c.name}</div>
                  {c.code === "general-liability" && (
                    <div className="text-sm text-muted">{view.policy.limitLabel}</div>
                  )}
                </td>
                <td className="px-4 py-3">
                  {c.effectiveFrom >= end ? (
                    "Never took effect"
                  ) : (
                    <>
                      {formatDate(c.effectiveFrom)} to {formatDate(end)}
                    </>
                  )}
                  {previous.map((v) => (
                    <div key={v.id} className="text-sm text-muted">
                      <s>From {formatDate(v.effectiveFrom)}</s>, corrected
                    </div>
                  ))}
                </td>
                <td className="money px-4 py-3 text-right">{formatCents(c.annualCents)}</td>
                <td className="money px-4 py-3 text-right">{formatCents(c.termPremiumCents)}</td>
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
      <p className="money whitespace-normal">
        {formatCents(calc.annualCents)} a year × {calc.days} of {calc.yearDays} days ={" "}
        <strong>{formatCents(calc.amountCents)}</strong>
      </p>
      <p className="text-muted">
        {calc.days} days, counted from {formatDate(calc.from)} up to {formatDate(calc.to)}.
      </p>
    </>
  );
}

const ACCOUNT_LABEL = {
  policyholder_receivable: "Owed by policyholder",
  written_premium: "Written premium",
  cash: "Cash at payment provider",
  refunds_payable: "Refunds on the way",
};

type Line = PolicyView["statement"][number];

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
            <p>This undoes the earlier charge in full. The corrected charge is on the next line.</p>
            <p className="text-muted">
              Earlier charge: {formatCents(calc.annualCents)} a year × {calc.days} of{" "}
              {calc.yearDays} days = {formatCents(calc.amountCents)}
            </p>
          </>
        )}
        {calc?.kind === "cancellation" && (
          <>
            <p>
              You keep paying only for days covered. {calc.earned.days} days:{" "}
              {formatCents(calc.earned.annualCents)} × {calc.earned.days} of {calc.earned.yearDays}{" "}
              = {formatCents(calc.earned.amountCents)}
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
        {line.action && (
          <p>
            {line.action.summary}. Recorded {recordedOn(line.action.recordedAt)} by{" "}
            {line.action.actorName}.
            {line.action.reason && (
              <span className="block text-muted">Reason: {line.action.reason}</span>
            )}
          </p>
        )}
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
        {broker && (
          <table className="w-full max-w-sm">
            <caption className="pb-1 text-left text-muted">Ledger entries</caption>
            <tbody>
              {[...line.postings, ...(settled?.postings ?? [])].map((p) => (
                <tr key={p.id}>
                  <td>{ACCOUNT_LABEL[p.account]}</td>
                  <td className="money text-right">{signed(p.amountCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

const GRID =
  "grid grid-cols-[1fr_auto] gap-x-4 px-4 sm:grid-cols-[6.5rem_1fr_7.5rem_7.5rem] sm:items-center";

/** Both roles see the same lines and the same maths. Brokers also see ledger entries. */
export function Statement({ view, broker = false }: { view: PolicyView; broker?: boolean }) {
  return (
    <div className="card overflow-hidden">
      <div className={`${GRID} hidden border-b border-line py-2 text-sm text-muted sm:grid`}>
        <span>Recorded</span>
        <span>Entry</span>
        <span className="text-right">Amount</span>
        <span className="text-right">Balance</span>
      </div>
      {view.statement.map((line) => (
        <details key={line.id} className="group border-b border-line last:border-0">
          <summary className={`${GRID} cursor-pointer list-none py-3 hover:bg-paper`}>
            <span className="col-span-2 text-sm text-muted sm:col-span-1">
              {recordedOn(line.postedAt)}
            </span>
            <span>
              <span className="font-medium">{line.description}</span>
              <span className="block text-sm text-muted">
                Effective {formatDate(line.effectiveDate)} ·{" "}
                <span className="underline underline-offset-2 group-open:hidden">Explain</span>
                <span className="hidden underline underline-offset-2 group-open:inline">Hide</span>
              </span>
            </span>
            <span className={`money text-right ${line.amountCents < 0 ? "text-brand" : ""}`}>
              {signed(line.amountCents)}
            </span>
            <span className="money hidden text-right font-medium sm:inline">
              {formatCents(line.balanceCents)}
            </span>
          </summary>
          <Explanation line={line} view={view} broker={broker} />
        </details>
      ))}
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
