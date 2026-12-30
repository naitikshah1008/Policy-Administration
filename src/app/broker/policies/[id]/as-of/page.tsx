import Form from "next/form";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { recordedOn } from "@/components/policy-sections";
import { Shell } from "@/components/shell";
import { BackLink, Balance, Section } from "@/components/ui";
import { knownOn } from "@/domain/as-of";
import { addDays, businessToday, formatDate, isIsoDate } from "@/domain/dates";
import { formatCents } from "@/domain/money";
import { requireBroker } from "@/server/auth";
import { getDb } from "@/server/db";
import { getPolicyView } from "@/server/queries";

export default async function AsOf({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ date?: string | string[] }>;
}) {
  const user = await requireBroker();
  const { id } = await params;
  const view = await getPolicyView(await getDb(), id);
  if (!view) notFound();

  const today = businessToday();
  const issued = businessToday(view.policy.createdAt);
  const within = (date: string) => (date < issued ? issued : date > today ? today : date);
  const lastAction = view.actions.at(-1);
  // Most useful to start just before the latest change.
  const start = lastAction ? addDays(businessToday(lastAction.recordedAt), -1) : today;
  const asked = (await searchParams).date;
  const date = within(typeof asked === "string" && isIsoDate(asked) ? asked : start);

  const then = knownOn(view, date);
  const now = knownOn(view, today);
  const since = view.actions.filter((a) => businessToday(a.recordedAt) > date);

  const shortcuts = view.actions.flatMap((a) => {
    const day = businessToday(a.recordedAt);
    if (a.type === "issued") return [{ day, label: "Policy issued" }];
    if (a.type === "coverage_added") return [{ day, label: "Coverage added" }];
    if (a.type === "date_corrected") {
      return [{ day: within(addDays(day, -1)), label: "Day before the correction" }];
    }
    if (a.type === "coverage_removed") {
      return [{ day: within(addDays(day, -1)), label: "Day before the removal" }];
    }
    if (a.type === "cancelled") {
      return [{ day: within(addDays(day, -1)), label: "Day before cancelling" }];
    }
    return [];
  });
  const uniqueShortcuts = shortcuts.filter(
    (s, i) => shortcuts.findIndex((other) => other.day === s.day) === i,
  );

  const cancelled = (from: string | null) =>
    from ? `Cancelled from ${formatDate(from)}` : "Not cancelled";
  const covered = (known: typeof now, coverageId: string) => {
    const coverage = known.coverages.find((c) => c.id === coverageId);
    if (!coverage) return "Not recorded yet";
    const until = coverage.endedEarly ? ` to ${formatDate(coverage.endedEarly)}` : "";
    return `From ${formatDate(coverage.effectiveFrom)}${until}, ${formatCents(coverage.premiumCents)}`;
  };
  const rows: { label: string; before: ReactNode; after: ReactNode; changed: boolean }[] = [
    ...now.coverages.map((c) => {
      const [before, after] = [covered(then, c.id), covered(now, c.id)];
      return { label: c.name, before, after, changed: before !== after };
    }),
    {
      label: "Policy",
      before: cancelled(then.cancelledFrom),
      after: cancelled(now.cancelledFrom),
      changed: then.cancelledFrom !== now.cancelledFrom,
    },
    ...(
      [
        ["Premium", "premiumCents"],
        ["Paid", "paidCents"],
        ["Refunded", "refundedCents"],
      ] as const
    ).map(([label, key]) => ({
      label,
      before: formatCents(then[key]),
      after: formatCents(now[key]),
      changed: then[key] !== now[key],
    })),
    {
      label: "Balance",
      before: <Balance cents={then.balanceCents} />,
      after: <Balance cents={now.balanceCents} />,
      changed: then.balanceCents !== now.balanceCents,
    },
  ];

  return (
    <Shell user={user}>
      <BackLink href={`/broker/policies/${id}`}>Back to {view.customer.name}</BackLink>
      <h1 className="text-2xl font-semibold tracking-tight">What we knew on a past date</h1>
      <p className="mt-1 max-w-prose text-muted">
        Policy {view.policy.number} as our records stood at the end of that day, before anything
        recorded later.
      </p>

      <Form action={`/broker/policies/${id}/as-of`} className="mt-6 flex flex-wrap items-end gap-3">
        <div>
          <label className="label" htmlFor="date">
            Date
          </label>
          <input
            key={date}
            id="date"
            name="date"
            type="date"
            required
            min={issued}
            max={today}
            defaultValue={date}
            className="field"
          />
        </div>
        <button type="submit" className="btn btn-primary">
          Show
        </button>
      </Form>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
        {uniqueShortcuts.map((s) => (
          <li key={s.day}>
            <Link
              href={`/broker/policies/${id}/as-of?date=${s.day}`}
              aria-current={s.day === date ? "page" : undefined}
              className={`underline underline-offset-2 ${s.day === date ? "font-medium text-brand" : ""}`}
            >
              {s.label}, {formatDate(s.day)}
            </Link>
          </li>
        ))}
      </ul>

      <div className="card mt-6 overflow-x-auto">
        <table className="stack-table w-full min-w-[34rem] text-left">
          <thead className="border-b border-line text-sm text-muted">
            <tr>
              <th className="px-4 py-2 font-medium">Changes are highlighted</th>
              <th className="px-4 py-2 font-medium">Known on {formatDate(date)}</th>
              <th className="px-4 py-2 font-medium">Known today</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.label}
                className={`border-b border-line align-top last:border-0 ${row.changed ? "bg-due-tint" : ""}`}
              >
                <th scope="row" className="px-4 py-3 font-medium">
                  {row.label}
                </th>
                <td data-label={`On ${formatDate(date)}`} className="px-4 py-3 tabular-nums">
                  {row.before}
                </td>
                <td
                  data-label="Today"
                  className={`px-4 py-3 tabular-nums ${row.changed ? "font-medium" : ""}`}
                >
                  {row.after}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Section title="Recorded since then">
        {since.length === 0 ? (
          <p className="text-muted">No changes to the policy have been recorded since that day.</p>
        ) : (
          <ol className="card divide-y divide-line">
            {since.map((a) => (
              <li key={a.id} className="flex flex-wrap justify-between gap-x-6 gap-y-1 px-4 py-3">
                <div>
                  <div className="font-medium">{a.summary}</div>
                  <div className="text-sm text-muted">
                    Took effect {formatDate(a.effectiveDate)} · Recorded {recordedOn(a.recordedAt)}{" "}
                    by {a.actorName}
                  </div>
                </div>
                {a.premiumCents !== 0 && (
                  <div className="money">
                    {a.premiumCents > 0 && "+"}
                    {formatCents(a.premiumCents)} premium
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
      </Section>
    </Shell>
  );
}
