# Decision log

## 2026-12-29

**Track 1, policy administration.** It is the closest to the role, and its scenario has one right
answer that can be worked out by hand.

**Corrections reverse and recharge.** Posting only the $70 difference would be shorter, but the
statement would not show how it came about. Reversing the full charge keeps the original, the
correction and the new amount visible, and repeated corrections cannot drift.

**Two dates on every change.** The date something takes effect and the date we recorded it are
different facts. Price depends only on the first.

**The database protects the ledger.** Triggers refuse edits, deletes and unbalanced entries, so a
bug in the app cannot quietly rewrite history.

**Pro rata cancellation, no penalty.** Many insurers charge a penalty when the customer cancels.
I left it out because it adds a second rule without changing how the workflow is built.

**Refunds are net of what is owed.** If the customer still owes $70 when the policy is cancelled,
the refund is $70 smaller. Refunding in full and then chasing $70 makes no sense.

**Credits wait for the broker.** If a correction lowers the premium on an active policy, the credit
stays on the account. Another change may use it, so the broker decides when to refund.

**Bank payments as well as cards.** A card succeeds or fails at once. A bank debit is the honest way
to show a pending payment.

**Resend for notices, not e-signature.** A correction changes what the customer owes, so they should
be told, and we should know whether the message arrived. E-signature would be a good next step, but
the correction in the scenario does not need one.

**No cancellation corrections.** Once cancelled, a policy is closed. Undoing it means clawing back a
refund that may already have been sent, which needs its own workflow.

**A check against Stripe, not just trust in webhooks.** A webhook can be missed. The Stripe check
page reads the ledger's cash entries and compares them with Stripe's records in both directions. It
never edits the ledger to make the two agree. It can only record a result Stripe really has.

**Ask before cancelling.** Cancelling sends a real refund and cannot be undone, so the app shows the
exact amount and asks first. Other changes do not ask, because the preview already shows the result
and a date can be corrected again.

**Three demo customers.** Once someone has corrected a policy, the next person cannot start the
scenario from the beginning. Three identical customers let several people try it.

**No to-do list for brokers.** I considered a list of unpaid balances and failed payments. With only
a few policies it would be nearly empty, and it does not help with the core workflow.
