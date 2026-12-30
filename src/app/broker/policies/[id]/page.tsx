import Link from "next/link";
import { notFound } from "next/navigation";
import { refundCreditAction, retryOutbox } from "@/app/actions";
import { EarnedPremium } from "@/components/earned-premium";
import { ActionButton } from "@/components/form";
import {
  CoverageTable,
  History,
  MoneyMovements,
  Notices,
  Statement,
} from "@/components/policy-sections";
import { Shell } from "@/components/shell";
import { BackLink, Balance, PolicyBadge, Section } from "@/components/ui";
import { businessToday, formatDate } from "@/domain/dates";
import { formatCents } from "@/domain/money";
import { requireBroker } from "@/server/auth";
import { getDb } from "@/server/db";
import { getPolicyView } from "@/server/queries";
import { ChangePanel } from "./change-panel";

const JUMP_LINKS = [
  ["#statement", "Statement"],
  ["#history", "Policy history"],
  ["#payments", "Payments and refunds"],
  ["#notices", "Notices"],
] as const;

export default async function BrokerPolicy({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireBroker();
  const { id } = await params;
  const view = await getPolicyView(await getDb(), id);
  if (!view) notFound();
  const { policy, customer, totals } = view;
  const unsent =
    view.refunds.some((r) => r.status === "pending" && !r.providerRefundId) ||
    view.notices.some((n) => n.status === "queued" || n.status === "failed");
  const facts = [
    ["Premium", formatCents(totals.premiumCents)],
    ["Paid", formatCents(totals.paidCents)],
    ["Refunded", formatCents(totals.refundedCents)],
  ];
  return (
    <Shell user={user}>
      <BackLink href="/broker">Back to policies</BackLink>
      <div className="flex flex-wrap items-start justify-between gap-x-10 gap-y-4">
        <div>
          <h1 className="flex flex-wrap items-center gap-3 text-2xl font-semibold tracking-tight">
            {customer.name} <PolicyBadge status={view.status} />
          </h1>
          <p className="mt-1 text-muted">
            {policy.number} · {formatDate(policy.startDate)} to {formatDate(policy.endDate)}
            {policy.cancelledEffective && (
              <> · cancelled from {formatDate(policy.cancelledEffective)}</>
            )}
          </p>
        </div>
        <dl className="flex flex-wrap gap-x-8 gap-y-3">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt className="text-sm text-muted">{label}</dt>
              <dd className="money text-lg">{value}</dd>
            </div>
          ))}
          <div>
            <dt className="text-sm text-muted">Balance</dt>
            <dd className="text-lg">
              <Balance cents={totals.balanceCents} />
            </dd>
          </div>
        </dl>
      </div>

      <nav aria-label="On this page" className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
        {!policy.cancelledEffective && (
          <a href="#change" className="btn btn-primary">
            Make a change
          </a>
        )}
        {JUMP_LINKS.map(([href, label]) => (
          <a key={href} href={href} className="text-sm underline underline-offset-2">
            {label}
          </a>
        ))}
      </nav>

      {totals.pendingCents > 0 && (
        <p className="mt-6 rounded-md bg-due-tint px-4 py-3 text-due">
          A payment of {formatCents(totals.pendingCents)} is pending. It counts once the bank
          confirms it.
        </p>
      )}
      {totals.balanceCents < 0 && (
        <div className="card mt-6 flex flex-wrap items-center justify-between gap-4 px-4 py-3">
          <p>
            The customer has a credit of {formatCents(-totals.balanceCents)}.{" "}
            {policy.cancelledEffective
              ? "The policy is cancelled, so it needs to be refunded."
              : "It will reduce their next charge unless you refund it."}
          </p>
          <ActionButton action={refundCreditAction} policyId={policy.id} busy="Refunding…">
            Refund {formatCents(-totals.balanceCents)}
          </ActionButton>
        </div>
      )}
      {unsent && (
        <div className="card mt-6 flex flex-wrap items-center justify-between gap-4 px-4 py-3">
          <p>A refund or notice has not been sent yet.</p>
          <ActionButton
            action={retryOutbox}
            policyId={policy.id}
            busy="Sending…"
            className="btn btn-quiet"
          >
            Send again
          </ActionButton>
        </div>
      )}

      <Section title="Coverage">
        <CoverageTable view={view} />
      </Section>
      <Section title="Premium earned so far">
        <p className="-mt-2 mb-3 text-muted">
          Based on days covered so far, not on what has been paid.
        </p>
        <EarnedPremium view={view} today={businessToday()} />
      </Section>
      {!policy.cancelledEffective && (
        <Section id="change" title="Make a change">
          <ChangePanel
            policyId={policy.id}
            term={view.term}
            today={businessToday()}
            balanceCents={totals.balanceCents}
            paidCents={totals.paidCents - totals.refundedCents}
            pendingCents={totals.pendingCents}
            coverages={view.coverages.map((c) => ({
              id: c.id,
              code: c.code,
              name: c.name,
              annualCents: c.annualCents,
              effectiveFrom: c.effectiveFrom,
              removedFrom: c.removedFrom,
              chargedCents: c.premiumCents,
            }))}
          />
        </Section>
      )}
      <Section id="statement" title="Statement">
        <Statement view={view} broker />
      </Section>
      <Section id="history" title="Policy history">
        <History view={view} />
        <Link
          href={`/broker/policies/${policy.id}/as-of`}
          className="mt-3 inline-block underline underline-offset-2"
        >
          See what we knew on a past date
        </Link>
      </Section>
      <Section id="payments" title="Payments and refunds">
        <MoneyMovements view={view} />
      </Section>
      <Section id="notices" title="Notices to the customer">
        <Notices view={view} broker />
      </Section>
    </Shell>
  );
}
