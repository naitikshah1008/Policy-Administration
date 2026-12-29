import Link from "next/link";
import { Shell } from "@/components/shell";
import { Balance, PolicyBadge } from "@/components/ui";
import { formatDate } from "@/domain/dates";
import { requirePolicyholder } from "@/server/auth";
import { getDb } from "@/server/db";
import { listPolicies } from "@/server/queries";

export default async function Account() {
  const user = await requirePolicyholder();
  const rows = await listPolicies(await getDb(), user.customerId);
  return (
    <Shell user={user}>
      <h1 className="mb-6 text-2xl font-semibold tracking-tight">Your policies</h1>
      {rows.length === 0 && (
        <p className="card p-6 text-muted">
          You have no policies yet. Your broker will issue one for you.
        </p>
      )}
      <ul className="space-y-3">
        {rows.map((p) => (
          <li key={p.id}>
            <Link
              href={`/account/policies/${p.id}`}
              className="card flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-4 hover:border-brand"
            >
              <span className="mr-auto">
                <span className="font-medium">General liability {p.number}</span>
                <span className="block text-sm text-muted">
                  {formatDate(p.startDate)} to {formatDate(p.endDate)}
                </span>
              </span>
              <PolicyBadge status={p.status} />
              <Balance cents={p.balanceCents} />
            </Link>
          </li>
        ))}
      </ul>
    </Shell>
  );
}
