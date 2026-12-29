import Link from "next/link";
import { Shell } from "@/components/shell";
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
      <h1 className="text-2xl font-semibold tracking-tight">Provider events</h1>
      <p className="mb-6 mt-1 max-w-prose text-muted">
        Every message from Stripe and Resend, and what it changed. An event that arrives twice is
        counted here but only acted on once.
      </p>
      {events.length === 0 ? (
        <p className="card p-6 text-muted">
          Nothing received yet. Events appear here after the first payment or email.
        </p>
      ) : (
        <div className="card overflow-x-auto">
          <table className="stack-table w-full min-w-[52rem] text-left">
            <thead className="border-b border-line text-sm text-muted">
              <tr>
                <th className="px-4 py-2 font-medium">Received</th>
                <th className="px-4 py-2 font-medium">Event</th>
                <th className="px-4 py-2 font-medium">Policy</th>
                <th className="px-4 py-2 font-medium">Result</th>
                <th className="px-4 py-2 text-right font-medium">Times received</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id} className="border-b border-line align-top last:border-0">
                  <td className="whitespace-nowrap px-4 py-3 text-sm">
                    {time.format(e.receivedAt)}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium wrap-anywhere">
                      {NAMES[e.provider]}: {e.type}
                    </div>
                    <div className="break-all text-sm text-muted">{e.id}</div>
                    {e.objectId && <div className="break-all text-sm text-muted">{e.objectId}</div>}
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
                  <td data-label="Result" className="px-4 py-3">
                    {e.outcome}
                  </td>
                  <td data-label="Times received" className="px-4 py-3 text-right tabular-nums">
                    {e.deliveries}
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
