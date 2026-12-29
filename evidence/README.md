# Sandbox integration evidence

Real records from the live app, taken on December 29, 2026. All money is test money, and all customers
are fictional. Payments and refunds go through **Stripe's sandbox**. Emails go through **Resend** to its
test inbox.

App screens use San Francisco time. Stripe's screens use UTC, which is 8 hours ahead.

## One refund, matched in both systems

Copper Kettle Bistro's policy was cancelled, and part of the refund was $5,360.00. The same two ids
appear in our app and in Stripe.

| | Id |
| --- | --- |
| Stripe's message | `evt_3UrzmA1PoejrSviJ0BtKaoPY` |
| The refund | `re_3UrzmA1PoejrSviJ0GiLy8zo` |

**In our app's log:**

![The app's log with the refund's message id and refund id](02-app-log-refund.png)

**In Stripe, the message it delivered to our app.** The amount is in cents, so 536000 is $5,360.00.

![Stripe's record of the same message, with both ids and the amount](09-stripe-webhook-refund.png)

**In Stripe, the original payment with the refund on it:**

![A $7,300 payment in Stripe with $5,360 refunded](07-stripe-refund.png)

Stripe also gives the refund a `txn_` id. That is the line on the Stripe balance for the same refund.

## Payments: failed, pending and successful

**A declined card, then a successful one.** The decline is recorded, and no money is added until the
payment succeeds.

![The app's log showing a failed payment followed by a successful one](03-app-log-payment-failed.png)

**A bank payment.** It stays pending until the bank confirms, and only then is $70.00 added.

![The app's log showing a bank payment going from pending to confirmed](04-app-log-bank-payment.png)

## A repeated message is counted once

We had Stripe send the same message again to test this. It arrived five times, and the payment was
recorded once.

![The app's log showing a message received five times and counted once](05-app-log-counted-once.png)

## Our records match Stripe's

The app compares its own ledger with Stripe's records. Every completed payment and refund matches.

![The app's Stripe check page showing no differences](01-app-stripe-check.png)

The same payments and refunds in Stripe:

![Stripe's list of payments and refunds](06-stripe-activity.png)

Stripe delivers its messages to the live app, which verifies and answers each one:

![Stripe's list of delivered webhook messages, all accepted](08-stripe-webhook-deliveries.png)

## Emails

Customers are told about every change that affects them. Each email here was delivered to Resend's
test inbox, and Resend reports that back to the app.

![Resend's list of delivered emails](10-resend-emails.png)

## Event log

A selection from the live app, in UTC.

| Time | Service | Event | Id | What the app did |
| --- | --- | --- | --- | --- |
| 12:45:20 | Stripe | `payment_intent.succeeded` | `evt_3UrzmF1PoejrSviJ19gYcRYG` | Already recorded. Received 5 times, counted once |
| 13:46:50 | Resend | `email.delivered` | `msg_3O9Nq0TkWl4vOxabX6rIuLocX4p` | Correction email marked as delivered |
| 13:49:35 | Stripe | `checkout.session.completed` | `evt_1Us0mR1PoejrSviJm8S06mcV` | Bank payment marked as pending |
| 13:49:52 | Stripe | `payment_intent.succeeded` | `evt_3Us0mQ1PoejrSviJ02oQqoev` | $70.00 added to the ledger |
| 13:49:53 | Stripe | `checkout.session.async_payment_succeeded` | `evt_1Us0mi1PoejrSviJk6dJULto` | Already recorded, nothing changed |
| 14:16:38 | Stripe | `payment_intent.payment_failed` | `evt_3Us1Cb1PoejrSviJ0sZ5pXtH` | Payment marked as failed |
| 14:16:52 | Stripe | `payment_intent.succeeded` | `evt_3Us1Cb1PoejrSviJ0NYE3hR6` | $1,100.00 added to the ledger |
| 14:18:16 | Stripe | `refund.updated` | `evt_3UrzmA1PoejrSviJ0BtKaoPY` | Refund of $5,360.00 already recorded |
| 14:18:17 | Resend | `email.delivered` | `msg_3O9RfEaspN60QthM8rvhHFZaJNn` | Cancellation email marked as delivered |

The demo data may have been reset since, so these policies may no longer be in the live app.
