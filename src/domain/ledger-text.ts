import type { Account, JournalKind } from "../server/schema";

export const ACCOUNT_LABELS: Record<Account, string> = {
  policyholder_receivable: "Owed by the customer",
  written_premium: "Premium",
  cash: "Cash at payment provider",
  refunds_payable: "Refunds on the way",
};

/** Each ledger event as a step a person can follow, in place of bare plus and minus signs. */
export const LEDGER_STEPS: Record<JournalKind, { title: string; meaning: string }> = {
  charge: {
    title: "Premium charged",
    meaning: "The customer owes more, and premium goes up.",
  },
  reversal: {
    title: "Earlier charge taken off",
    meaning: "The customer owes less, and premium goes down.",
  },
  corrected_charge: {
    title: "Correct charge added",
    meaning: "The customer owes more, and premium goes up.",
  },
  cancellation_credit: {
    title: "Unused premium given back",
    meaning: "The customer owes less, and premium goes down.",
  },
  payment: {
    title: "Payment received",
    meaning: "Cash goes up, and the customer owes less.",
  },
  refund: {
    title: "Refund approved",
    meaning: "The customer's credit becomes a refund on the way.",
  },
  refund_settled: {
    title: "Refund sent",
    meaning: "Cash goes down, and this refund is no longer on the way.",
  },
  refund_failed: {
    title: "Refund failed",
    meaning: "The money goes back on the customer's account as a credit.",
  },
};
