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

**A policy is active before it is paid.** The brief treats issuing and paying as separate steps, so
cover starts on the policy's start date and the premium shows as due. If the customer never pays, the
broker can cancel, and only the days covered are owed. Holding cover until payment would need its own
rules for the time in between.

**Pro rata cancellation, no penalty.** Many insurers charge a penalty when the customer cancels.
I left it out because it adds a second rule without changing how the workflow is built.

**Refunds are net of what is owed.** If the customer still owes $70 when the policy is cancelled,
the refund is $70 smaller. Refunding in full and then chasing $70 makes no sense.

**Credits wait for the broker.** If a correction or removal lowers the premium on an active policy, the
credit stays on the account. Another change may use it, so the broker decides when to refund.

**Bank payments as well as cards.** A card succeeds or fails at once. A bank debit is the honest way
to show a pending payment.

**Money counts only when Stripe confirms it.** A pending payment does not lower the balance, because the
bank can still refuse it. It is shown separately, so the customer knows it is on the way.

**Everything counts once.** Stripe can repeat a message, and people click twice. Each message is stored
once by its id, each payment can reach the ledger only once, and a repeated request to issue a policy
returns the first one.

**Resend for notices, not e-signature.** A correction changes what the customer owes, so they should
be told, and we should know whether the message arrived. E-signature would be a good next step, but
the correction in the scenario does not need one.

**No cancellation corrections.** Once cancelled, a policy is closed. Undoing it means clawing back a
refund that may already have been sent, which needs its own workflow.

**The policy's own start date is fixed.** General liability is the base of the policy, so moving its
date could change the end date and the price of every added coverage. The broker cancels from the first
day and issues again. Added coverage, which the scenario is about, can be corrected.

**A check against Stripe, not just trust in webhooks.** A webhook can be missed. The Stripe check
page reads the ledger's cash entries and compares them with Stripe's records in both directions. It
never edits the ledger to make the two agree. It can only record a result Stripe really has.

## 2026-12-30

**One coverage can end early.** A cafe may stop serving alcohol and keep its policy. Added coverage can be
removed under the same pro rata rule, and the credit waits for the broker. A removal is final, like a
cancellation, so that coverage cannot be corrected or added again. General liability cannot be removed,
because it is the policy itself.
