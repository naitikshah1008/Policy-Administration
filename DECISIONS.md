# Decision log

## 2026-12-29

**I picked Track 1, policy administration.** It's the closest to the role. I could also work out the
scenario's answer by hand, so I'd know if the app got it wrong.

**A correction reverses the old charge and adds a new one.** I could have just posted the $70 difference,
but then nobody could see where the $70 came from. This way the original charge, the correction and the
new charge all stay on the statement.

**Every change has two dates.** One is when it takes effect and the other is when it was recorded. Only
the first one affects the price, so finding a mistake late doesn't change the amount.

**The database protects the ledger too.** It refuses edits, deletes and entries that don't balance. I
didn't want to rely only on my app code for this.

**A policy is active before it's paid.** The brief has issuing and paying as separate steps, so I did the
same. If the customer never pays, the broker can cancel and only the days covered are owed.

**Money only counts when Stripe confirms it.** I added bank payments because they stay pending for a while,
and a pending payment can still fail. So I show it separately and don't lower the balance yet. If Stripe
sends the same message twice, it only counts once.

**There's no cancellation penalty.** Many insurers charge one, but I kept one simple rule: you pay for the
days you were covered.

**Refunds take off what's still owed.** If the customer owes $70 when the policy is cancelled, the refund
is $70 smaller.

**A cancelled policy stays cancelled.** The refund may already have been sent, so undoing it would mean
charging the customer again. I left that out for now.

**The policy's own start date can't be corrected.** Moving it could change the end date and the price of
every added coverage. For now the broker cancels from the first day and issues a new policy. Added
coverage can be corrected.

**I added a page that checks our records against Stripe.** A message from Stripe could get lost and we
wouldn't know. The page shows any difference. If we missed something, the broker can record what Stripe
confirmed, but it never edits old entries.

## 2026-12-30

**The broker can now remove one coverage.** While testing, I noticed the only way to end one coverage was to
cancel the whole policy. But a cafe might stop serving alcohol and keep everything else. It charges for the
days used, like cancelling, but the rest stays as a credit until the broker refunds it. Once removed, that
coverage can't be added again.
