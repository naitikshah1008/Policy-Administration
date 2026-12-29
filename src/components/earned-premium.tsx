import { formatDate } from "@/domain/dates";
import { earnedPremium } from "@/domain/earned";
import { formatCents } from "@/domain/money";
import type { PolicyView } from "@/server/queries";

/** What cancelling today would do to the account, in one sentence. */
function outcome(view: PolicyView, unearnedCents: number): string {
  const { cancelledEffective } = view.policy;
  if (cancelledEffective) {
    return view.status === "cancelling"
      ? `The policy is set to end on ${formatDate(cancelledEffective)}. Premium after that date has already been returned.`
      : `Cover ended on ${formatDate(cancelledEffective)}. Premium after that date has been returned.`;
  }
  if (view.status === "expired") return "The term is over, so all of the premium is earned.";
  const after = view.totals.balanceCents - unearnedCents;
  const when = view.status === "upcoming" ? "before it starts" : "today";
  if (after < 0) return `If cancelled ${when}, ${formatCents(-after)} would be refunded.`;
  if (after > 0) {
    return `If cancelled ${when}, nothing would be refunded and ${formatCents(after)} would still be owed.`;
  }
  return `If cancelled ${when}, nothing would be refunded or owed.`;
}

export function EarnedPremium({ view, today }: { view: PolicyView; today: string }) {
  const earned = earnedPremium(
    { ...view, cancelledEffective: view.policy.cancelledEffective },
    today,
  );
  return (
    <div className="card overflow-x-auto">
      <table className="stack-table w-full min-w-[36rem] text-left">
        <thead className="border-b border-line text-sm text-muted">
          <tr>
            <th className="px-4 py-2 font-medium">Coverage</th>
            <th className="px-4 py-2 font-medium">Days covered</th>
            <th className="px-4 py-2 text-right font-medium">Charged</th>
            <th className="px-4 py-2 text-right font-medium">Earned</th>
            <th className="px-4 py-2 text-right font-medium">Not yet earned</th>
          </tr>
        </thead>
        <tbody>
          {earned.lines.map((line) => (
            <tr key={line.id} className="border-b border-line">
              <td className="px-4 py-3 font-medium">{line.name}</td>
              <td data-label="Days covered" className="px-4 py-3">
                <div>
                  <span className="tabular-nums">
                    {line.days} of {line.totalDays}
                  </span>
                  <span aria-hidden="true" className="mt-1.5 block h-1.5 w-32 rounded-full bg-line">
                    <span
                      className="block h-full rounded-full bg-brand"
                      style={{
                        width: `${line.totalDays ? (line.days / line.totalDays) * 100 : 0}%`,
                      }}
                    />
                  </span>
                </div>
              </td>
              <td data-label="Charged" className="money px-4 py-3 text-right">
                {formatCents(line.chargedCents)}
              </td>
              <td data-label="Earned" className="money px-4 py-3 text-right">
                {formatCents(line.earnedCents)}
              </td>
              <td data-label="Not yet earned" className="money px-4 py-3 text-right">
                {formatCents(line.unearnedCents)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot className="font-semibold">
          <tr>
            <td className="px-4 py-3" colSpan={2}>
              Total
            </td>
            <td data-label="Charged" className="money px-4 py-3 text-right">
              {formatCents(earned.chargedCents)}
            </td>
            <td data-label="Earned" className="money px-4 py-3 text-right">
              {formatCents(earned.earnedCents)}
            </td>
            <td data-label="Not yet earned" className="money px-4 py-3 text-right">
              {formatCents(earned.unearnedCents)}
            </td>
          </tr>
        </tfoot>
      </table>
      <p className="border-t border-line bg-paper px-4 py-3">
        {outcome(view, earned.unearnedCents)}
      </p>
    </div>
  );
}
