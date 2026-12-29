import { formatCents } from "./money";

const pendingNote = (pendingCents: number) =>
  pendingCents > 0
    ? ` A pending payment of ${formatCents(pendingCents)} is not counted. If it succeeds, anything extra becomes a credit.`
    : "";

/** What a cancellation does to the account, given the balance it would leave. */
export function cancelNote(input: {
  afterCents: number;
  paidCents: number;
  pendingCents: number;
}): string {
  const { afterCents, paidCents, pendingCents } = input;
  const note =
    afterCents < 0
      ? `${formatCents(-afterCents)} will be refunded to the original payment method.`
      : afterCents === 0
        ? "Nothing is left to refund or pay."
        : paidCents === 0
          ? "Nothing has been paid, so there is nothing to refund."
          : "Premium already used is still owed, so nothing is refunded.";
  return note + pendingNote(pendingCents);
}

/** The same, for a broker who is only asking what would happen. */
export function ifCancelled(input: {
  afterCents: number;
  pendingCents: number;
  when: string;
}): string {
  const { afterCents, pendingCents, when } = input;
  const result =
    afterCents < 0
      ? `${formatCents(-afterCents)} would be refunded`
      : afterCents === 0
        ? "nothing would be refunded or owed"
        : `nothing would be refunded and ${formatCents(afterCents)} would still be owed`;
  return `If cancelled ${when}, ${result}.${pendingNote(pendingCents)}`;
}

/** Tells the customer where their refund is. Says "sent" only for money that was sent. */
export function refundNote(
  refunds: { status: "pending" | "succeeded" | "failed"; amountCents: number }[],
  balanceCents: number,
): string | null {
  const total = (status: string) =>
    refunds.filter((r) => r.status === status).reduce((sum, r) => sum + r.amountCents, 0);
  const [sent, waiting] = [total("succeeded"), total("pending")];
  const parts: string[] = [];
  if (sent > 0) parts.push(`Refund of ${formatCents(sent)} sent to your original payment method.`);
  if (waiting > 0) {
    parts.push(`Refund of ${formatCents(waiting)} is on its way to your original payment method.`);
  }
  if (total("failed") > 0 && balanceCents < 0) {
    parts.push("A refund did not go through, so that money is back on your account.");
  }
  return parts.length > 0 ? parts.join(" ") : null;
}

type Prorated = { annualCents: number; amountCents: number; days: number; yearDays: number };

/** What a price is based on, in a phrase. */
export function priceBasis({ annualCents, days, yearDays }: Omit<Prorated, "amountCents">): string {
  return days === yearDays
    ? `${formatCents(annualCents)} for the full year`
    : `${formatCents(annualCents)} a year, for ${days} of ${yearDays} days`;
}

/** The sum itself, written so it can be checked on a calculator. */
export function priceSum(calc: Prorated): string {
  if (calc.days === calc.yearDays) return priceBasis(calc);
  const { annualCents, amountCents, days, yearDays } = calc;
  return `${formatCents(annualCents)} a year ÷ ${yearDays} days × ${days} ${days === 1 ? "day" : "days"} = ${formatCents(amountCents)}`;
}
