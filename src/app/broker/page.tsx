import Link from "next/link";
import { Shell } from "@/components/shell";
import { Balance, MoneyBadge, PolicyBadge } from "@/components/ui";
import { formatDate } from "@/domain/dates";
import { requireBroker } from "@/server/auth";
import { getDb } from "@/server/db";
import { listPolicies } from "@/server/queries";

export default async function BrokerHome() {
  const user = await requireBroker();
  const rows = await listPolicies(await getDb());
  return (
    <Shell user={user}>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Policies</h1>
        <Link href="/broker/policies/new" className="btn btn-primary">
          Issue a policy
        </Link>
      </div>
      {rows.length === 0 ? (
        <p className="card p-6 text-muted">No policies yet. Issue the first one to get started.</p>
      ) : (
        <div className="card overflow-x-auto">
          <table className="stack-table w-full min-w-[46rem] text-left">
            <thead className="border-b border-line text-sm text-muted">
              <tr>
                <th className="px-4 py-2 font-medium">Customer</th>
                <th className="px-4 py-2 font-medium">Term</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Last payment</th>
                <th className="px-4 py-2 text-right font-medium">Balance</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} className="border-b border-line last:border-0 hover:bg-paper">
                  <td className="px-4 py-3">
                    <Link href={`/broker/policies/${p.id}`} className="font-medium hover:underline">
                      {p.customerName}
                    </Link>
                    <div className="text-sm text-muted">{p.number}</div>
                  </td>
                  <td data-label="Term" className="px-4 py-3">
                    {formatDate(p.startDate)} to {formatDate(p.endDate)}
                  </td>
                  <td data-label="Status" className="px-4 py-3">
                    <PolicyBadge status={p.status} />
                  </td>
                  <td data-label="Last payment" className="px-4 py-3">
                    {p.lastPayment ? (
                      <MoneyBadge status={p.lastPayment.status} />
                    ) : (
                      <span className="text-muted">None</span>
                    )}
                  </td>
                  <td data-label="Balance" className="px-4 py-3 text-right">
                    <Balance cents={p.balanceCents} />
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
