import Link from "next/link";
import { Shell } from "@/components/shell";
import { eventResult, eventTitle, objectLabel } from "@/domain/event-text";
import { requireBroker } from "@/server/auth";
import { getDb } from "@/server/db";
import { listEvents } from "@/server/queries";

const NAMES = { stripe: "Stripe", resend: "Resend", simulated: "Simulated" };

export default async function Events() {
  const user = await requireBroker();
  const events = await listEvents(await getDb());
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    dateStyle: "medium",
    timeStyle: "medium",
  });
  return (
    <Shell user={user}>
      <h1 className="text-2xl font-semibold tracking-tight">Stripe and Resend log</h1>
      <p className="mb-6 mt-1 max-w-prose text-muted">
        Stripe handles payments and Resend sends emails. This lists each message they sent us and
        what we did with it. Stripe often sends several about the same payment or refund, so many
        say it was already recorded. Money is only ever added once.
      </p>
      {events.length === 0 ? (
        <p className="card p-6 text-muted">
          Nothing received yet. Messages appear here after the first payment or email.
        </p>
      ) : (
        <div className="card overflow-x-auto">
          <table className="stack-table w-full min-w-[46rem] text-left">
            <thead className="border-b border-line text-sm text-muted">
              <tr>
                <th className="px-4 py-2 font-medium">Received</th>
                <th className="px-4 py-2 font-medium">What happened</th>
                <th className="px-4 py-2 font-medium">Policy</th>
                <th className="px-4 py-2 font-medium">What we did</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id} className="border-b border-line align-top last:border-0">
                  <td className="whitespace-nowrap px-4 py-3 text-sm">
                    {time.format(e.receivedAt)}
                  </td>
                  <td className="px-4 py-3">
                    <p>
                      <span className="font-medium">{eventTitle(e.type, e.status)}</span>{" "}
                      <span className="text-sm text-muted">{NAMES[e.provider]}</span>
                    </p>
                    {e.emailSubject && <p className="text-sm text-muted">{e.emailSubject}</p>}
                    <details className="mt-1 text-sm">
                      <summary className="inline-block text-muted underline underline-offset-2">
                        Details
                      </summary>
                      <dl className="mt-1 space-y-1 text-muted">
                        <div>
                          <dt className="inline">Sent as: </dt>
                          <dd className="inline wrap-anywhere">{e.type}</dd>
                        </div>
                        <div>
                          <dt className="inline">Message ID: </dt>
                          <dd className="inline wrap-anywhere">{e.id}</dd>
                        </div>
                        {e.objectId && (
                          <div>
                            <dt className="inline">
                              {e.provider === "resend" ? "Email ID" : objectLabel(e.objectId)}:{" "}
                            </dt>
                            <dd className="inline wrap-anywhere">{e.objectId}</dd>
                          </div>
                        )}
                      </dl>
                    </details>
                  </td>
                  <td
                    data-label={e.policyId ? "Policy" : undefined}
                    className="whitespace-nowrap px-4 py-3"
                  >
                    {e.policyId && (
                      <Link className="underline" href={`/broker/policies/${e.policyId}`}>
                        {e.policyNumber}
                      </Link>
                    )}
                  </td>
                  <td data-label="What we did" className="px-4 py-3">
                    <div>
                      {eventResult(e.outcome)}
                      {e.deliveries > 1 && (
                        <span className="mt-1 block font-medium text-due">
                          Received {e.deliveries} times, counted once
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Shell>
  );
}
