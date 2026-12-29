import Link from "next/link";
import { Suspense } from "react";
import { Shell } from "@/components/shell";
import { Badge } from "@/components/ui";
import { formatCents } from "@/domain/money";
import { requireBroker } from "@/server/auth";
import { paymentProvider } from "@/server/config";
import { getDb } from "@/server/db";
import { checkAgainstStripe } from "@/server/stripe-check";
import { UpdateButton } from "./update-button";

const OUTCOME = {
  match: ["good", "Matches"],
  waiting: ["wait", "Waiting"],
  mismatch: ["bad", "Check this"],
} as const;

const time = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  dateStyle: "medium",
  timeStyle: "short",
});

async function loadCheck() {
  try {
    return await checkAgainstStripe(await getDb());
  } catch (error) {
    console.error("Stripe check failed", error);
    return null;
  }
}

async function Results() {
  if (paymentProvider() !== "stripe") {
    return (
      <p className="card p-6 text-muted">
        Payments are simulated here, so there is nothing to compare. Connect Stripe to use this
        page.
      </p>
    );
  }
  const check = await loadCheck();
  if (!check) {
    return (
      <p className="card p-6 text-bad">
        Stripe could not be reached, so nothing was compared. Reload the page to try again.
      </p>
    );
  }
  const net = (side: { received: number; refunded: number }) => side.received - side.refunded;
  const rows = [
    ["Payments received", check.app.received, check.stripe.received],
    ["Refunds sent", check.app.refunded, check.stripe.refunded],
    ["Money held", net(check.app), net(check.stripe)],
  ] as const;
  const problems = check.mismatches;
  return (
    <>
      <p
        className={`rounded-md px-4 py-3 font-medium ${problems ? "bg-bad-tint text-bad" : "bg-brand-tint text-brand"}`}
      >
        {problems
          ? `${problems} ${problems === 1 ? "record does" : "records do"} not match Stripe.`
          : "Every completed payment and refund matches Stripe."}
        {check.waiting > 0 && ` ${check.waiting} still waiting for the bank.`}
      </p>

      <div className="card mt-6 overflow-x-auto">
        <table className="stack-table w-full text-left">
          <thead className="border-b border-line text-sm text-muted">
            <tr>
              <th className="px-4 py-2 font-medium">Completed</th>
              <th className="px-4 py-2 text-right font-medium">This app</th>
              <th className="px-4 py-2 text-right font-medium">Stripe</th>
              <th className="px-4 py-2 text-right font-medium">Difference</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, ours, theirs]) => (
              <tr key={label} className="border-b border-line last:border-0 last:font-semibold">
                <td className="px-4 py-3 max-md:font-medium">{label}</td>
                <td data-label="This app" className="money px-4 py-3 text-right">
                  {formatCents(ours)}
                </td>
                <td data-label="Stripe" className="money px-4 py-3 text-right">
                  {formatCents(theirs)}
                </td>
                <td
                  data-label="Difference"
                  className={`money px-4 py-3 text-right ${ours === theirs ? "" : "text-bad"}`}
                >
                  {formatCents(theirs - ours)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2 className="mb-3 mt-10 text-lg font-semibold">Each payment and refund, newest first</h2>
      {check.results.length === 0 ? (
        <p className="card p-6 text-muted">No money has moved yet.</p>
      ) : (
        <ul className="card divide-y divide-line">
          {check.results.map((r) => {
            const [tone, label] = OUTCOME[r.outcome];
            return (
              <li
                key={`${r.kind}-${r.stripeId}-${r.note}`}
                className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3"
              >
                <div className="mr-auto">
                  <p>
                    <span className="font-medium">
                      {r.kind === "payment" ? "Payment" : "Refund"}
                    </span>{" "}
                    <Link className="underline" href={`/broker/policies/${r.policyId}`}>
                      {r.policy?.customer}, {r.policy?.number}
                    </Link>
                  </p>
                  <p className="text-sm text-muted">{time.format(r.createdAt)}</p>
                  {r.stripeId && <p className="break-all text-sm text-muted">{r.stripeId}</p>}
                  {r.outcome !== "match" && (
                    <p className={`text-sm ${r.outcome === "mismatch" ? "text-bad" : "text-due"}`}>
                      {r.note}
                    </p>
                  )}
                </div>
                {r.canUpdate && r.stripeId && <UpdateButton stripeId={r.stripeId} />}
                <Badge tone={tone}>{label}</Badge>
                <dl className="flex gap-4 text-right">
                  <div className="w-24">
                    <dt className="text-sm text-muted">This app</dt>
                    <dd className="money">{formatCents(r.appCents)}</dd>
                  </div>
                  <div className="w-24">
                    <dt className="text-sm text-muted">Stripe</dt>
                    <dd className="money">{formatCents(r.stripeCents)}</dd>
                  </div>
                </dl>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-4 max-w-prose text-sm text-muted">
        {check.elsewhere > 0 &&
          `Stripe also has ${check.elsewhere} ${check.elsewhere === 1 ? "record" : "records"} for policies that are not in this app, from before a reset or from another copy. `}
        {check.incomplete && "Only the most recent 1,000 records were checked. "}
        Amounts are before Stripe's fees.
      </p>
    </>
  );
}

export default async function StripeCheck() {
  const user = await requireBroker();
  return (
    <Shell user={user}>
      <h1 className="text-2xl font-semibold tracking-tight">Stripe check</h1>
      <p className="mb-6 mt-1 max-w-prose text-muted">
        Compares the cash in this app's ledger with Stripe's own records, asked for fresh each time
        you open this page.
      </p>
      <Suspense fallback={<p className="card p-6 text-muted">Asking Stripe…</p>}>
        <Results />
      </Suspense>
    </Shell>
  );
}
