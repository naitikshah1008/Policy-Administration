import { notFound } from "next/navigation";
import { pay } from "@/app/actions";
import { ActionButton } from "@/components/form";
import {
  CoverageTable,
  History,
  MoneyMovements,
  Notices,
  Statement,
} from "@/components/policy-sections";
import { Shell } from "@/components/shell";
import { BackLink, PolicyBadge, Section } from "@/components/ui";
import { formatDate } from "@/domain/dates";
import { formatCents } from "@/domain/money";
import { refundNote } from "@/domain/wording";
import { requireOwnPolicy } from "@/server/auth";
import { getDb } from "@/server/db";
import { flushOutbox } from "@/server/outbox";
import { getPolicyView, type PolicyView } from "@/server/queries";
import { syncCheckout } from "@/server/stripe";

function AmountDue({ view }: { view: PolicyView }) {
  const { balanceCents, pendingCents } = view.totals;
  const last = view.payments.filter((p) => p.status !== "expired").at(-1);
  const lastAction = view.actions.at(-1);
  const refunded = refundNote(view.refunds, balanceCents);
  const cancelled = view.policy.cancelledEffective !== null;
  return (
    <div className="card mt-6 flex flex-wrap items-center justify-between gap-6 p-6">
      <div className="max-w-prose">
        <p className="text-muted">{balanceCents < 0 ? "Credit on your account" : "Amount due"}</p>
        <p className="money text-4xl font-semibold tracking-tight">
          {formatCents(Math.abs(balanceCents))}
        </p>
        {pendingCents > 0 ? (
          <p className="mt-2 text-due">
            Your payment of {formatCents(pendingCents)} is pending. Bank payments can take a few
            days to confirm.
          </p>
        ) : last?.status === "failed" && balanceCents > 0 ? (
          <p className="mt-2 text-bad">
            Your last payment failed
            {last.failureMessage ? `: ${last.failureMessage.replace(/\.$/, "")}` : ""}. You have not
            been charged.
          </p>
        ) : lastAction?.type === "date_corrected" || lastAction?.type === "coverage_removed" ? (
          <p className="mt-2">
            {lastAction.summary}. That {lastAction.premiumCents >= 0 ? "added" : "took off"}{" "}
            {formatCents(Math.abs(lastAction.premiumCents))}.
          </p>
        ) : refunded && (cancelled || lastAction?.type === "credit_refunded") ? (
          <p className="mt-2">{refunded}</p>
        ) : null}
        {balanceCents < 0 && (
          <p className="mt-2 text-muted">
            {cancelled
              ? "Your broker can refund this to you."
              : "This comes off your next charge, or your broker can refund it."}
          </p>
        )}
      </div>
      {balanceCents > 0 && pendingCents === 0 && (
        <ActionButton action={pay} policyId={view.policy.id} busy="Opening checkout…">
          Pay {formatCents(balanceCents)}
        </ActionButton>
      )}
    </div>
  );
}

export default async function PolicyholderPolicy({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ payment?: string }>;
}) {
  const { id } = await params;
  const { user } = await requireOwnPolicy(id);
  const db = await getDb();
  let view = await getPolicyView(db, id);
  const { payment } = await searchParams;
  if (payment && view?.payments.some((p) => p.id === payment)) {
    // Back from checkout. The webhook is the main path; this covers a slow one.
    try {
      await syncCheckout(db, payment);
      await flushOutbox(db, id);
    } catch (error) {
      console.error("Could not check the payment with Stripe", error);
    }
    view = await getPolicyView(db, id);
  }
  if (!view) notFound();
  return (
    <Shell user={user}>
      <BackLink href="/account">Back to your policies</BackLink>
      <h1 className="flex flex-wrap items-center gap-3 text-2xl font-semibold tracking-tight">
        Your general liability policy <PolicyBadge status={view.status} />
      </h1>
      <p className="mt-1 text-muted">
        {view.customer.name} · {view.policy.number} · {formatDate(view.policy.startDate)} to{" "}
        {formatDate(view.policy.endDate)}
      </p>
      <AmountDue view={view} />
      <Section title="What you are covered for">
        <CoverageTable view={view} />
      </Section>
      <Section title="Statement">
        <Statement view={view} />
      </Section>
      <Section title="Changes to your policy">
        <History view={view} />
      </Section>
      <Section title="Payments and refunds">
        <MoneyMovements view={view} />
      </Section>
      <Section title="Messages from us">
        <Notices view={view} />
      </Section>
    </Shell>
  );
}
