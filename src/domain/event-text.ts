/** Plain-English wording for the messages Stripe and Resend send us. */
const TITLES: Record<string, string> = {
  "checkout.session.completed": "Checkout finished",
  "checkout.session.async_payment_succeeded": "Bank payment confirmed",
  "checkout.session.async_payment_failed": "Bank payment failed",
  "checkout.session.expired": "Checkout closed without paying",
  "payment_intent.succeeded": "Payment succeeded",
  "payment_intent.payment_failed": "Payment failed",
  "refund.created": "Refund created",
  "refund.updated": "Refund updated",
  "refund.failed": "Refund failed",
  "email.sent": "Email sent",
  "email.delivered": "Email delivered",
  "email.bounced": "Email bounced",
  "email.failed": "Email failed",
  "payment.succeeded": "Payment succeeded",
  "payment.pending": "Payment pending",
  "payment.failed": "Payment failed",
};

export function eventTitle(type: string, status: string | null): string {
  if (type === "refund.updated" && status === "succeeded") return "Refund completed";
  return TITLES[type] ?? type;
}

export function eventResult(outcome: string): string {
  if (outcome.startsWith("No change")) return "Already recorded, nothing changed";
  if (outcome.startsWith("Ignored")) return "Not about this app's records, ignored";
  if (outcome === "Recorded, no status change") return "Noted, nothing changed";
  const posted = /^Payment posted: (.+)$/.exec(outcome);
  if (posted) return `${posted[1]} added to the ledger`;
  const words: Record<string, string> = {
    "Payment pending": "Payment marked as pending",
    "Payment failed": "Payment marked as failed",
    "Payment expired": "Checkout marked as not completed",
    "Refund submitted": "Refund marked as pending",
    "Refund settled": "Refund added to the ledger",
    "Refund failed, credit restored": "Credit put back on the account",
    "Notice delivered": "Email marked as delivered",
    "Notice bounced": "Email marked as bounced",
    "Notice failed": "Email marked as failed",
  };
  return words[outcome] ?? outcome;
}

/** What the second id on an event refers to, so it can be looked up at the provider. */
export function objectLabel(id: string): string {
  if (id.startsWith("pi_")) return "Payment ID";
  if (/^(re|pyr)_/.test(id)) return "Refund ID";
  if (id.startsWith("cs_")) return "Checkout ID";
  return "Record ID";
}
