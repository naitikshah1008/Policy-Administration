# Policy Desk

[![Checks](https://github.com/naitikshah1008/Policy-Desk/actions/workflows/checks.yml/badge.svg)](https://github.com/naitikshah1008/Policy-Desk/actions/workflows/checks.yml)

**Corgi work trial, Track 1: Policy administration.**

Brokers issue a commercial policy, change it, correct it and cancel it. Policyholders see their
coverage, pay what is due, and can open any amount to see how it was worked out.

- **[Open the live app](https://policy-desk-trial.vercel.app)**
- [Decision log](DECISIONS.md)
- [Sandbox evidence for Stripe and Resend](evidence/README.md)

## Try the debrief scenario

Three demo customers are ready, each stopped just before the mistake is found: the policy and an
extra coverage are both paid, and the extra coverage was recorded three weeks ago. If someone has
already used one, pick another.

1. Sign in as the **broker** and open **Harbor & Pine Cafe**
   (or Copper Kettle Bistro, or Lakeside Taproom).
2. Under **Make a change**, choose **Correct a start date**. Move liquor liability one week
   earlier and give a reason. The preview shows the result before you save.
3. The original charge stays on the statement, and a new line reads "Correction: Liquor liability
   began 7 days earlier, +$70.00". Open it to see the earlier charge taken off, the correct charge
   and the ledger entries behind both. The balance is **$70.00 due**.
4. Sign in as **that customer** to see the same amount explained, and pay it.

Try a later date instead: the customer gets a credit, which the broker can refund.

### Demo sign-ins

Every account uses the password **`policy-desk-demo`**. The sign-in page can fill them in for you.

| Role | Email | Customer |
| --- | --- | --- |
| Broker | `broker@example.com` | Sees every policy |
| Policyholder | `owner@example.com` | Harbor & Pine Cafe |
| Policyholder | `owner2@example.com` | Copper Kettle Bistro |
| Policyholder | `owner3@example.com` | Lakeside Taproom |

### Test payments

| To see | Use |
| --- | --- |
| A successful card | `4242 4242 4242 4242`, any future date, any three digits |
| A declined card | `4000 0000 0000 0002` |
| A pending payment | US bank account, then Stripe's test bank |

## Pricing

The rates are made up. The broker sees the suggested premium and can change it.

**General liability**, per year = annual revenue ÷ $1,000 × rate × limit factor, with a minimum of
$500.

| Type of business | Rate per $1,000 of revenue |
| --- | ---: |
| Office / professional | $1.25 |
| Retail store | $3.10 |
| Restaurant | $5.00 |
| Contractor | $7.80 |

| Limit | Factor |
| --- | ---: |
| $1M per occurrence / $2M aggregate | 1.0 |
| $2M per occurrence / $4M aggregate | 1.2 |

For example, a restaurant with $1.46M of revenue and the lower limit pays 1,460 × $5.00 = **$7,300** a
year.

| Added coverage | Per year |
| --- | ---: |
| Liquor liability | $3,650 |
| Hired and non-owned auto | $1,460 |
| Damage to rented premises, higher limit | $547.50 |
| Employee benefits liability | $292 |

## How the money works

**Premium** = annual premium × days covered ÷ days in the policy year, rounded half up to a cent.
The policy year runs from the start date to its anniversary, so a full term always costs exactly
the annual premium, including in leap years.

**Two dates.** Every change stores when it takes effect and when it was recorded. Only the
effective date affects the price, so finding a mistake three weeks late does not change the amount.
Under **Policy history**, brokers can pick a past date and see what the records said that day, next
to what they say now.

**Corrections** reverse the earlier charge in full, then charge again from the right date. Nothing
is edited.

| Entry | Calculation | Amount |
| --- | --- | ---: |
| Original charge | $3,650 × 296 ÷ 365 | +$2,960 |
| Payment | | −$2,960 |
| Reversal | | −$2,960 |
| Corrected charge, 7 days earlier | $3,650 × 303 ÷ 365 | +$3,030 |
| **Due** | | **$70** |

**Cancellation** is pro rata with no penalty. We keep the premium for days covered and return the
rest. Anything still owed is taken off first. A Stripe refund belongs to one payment, so a large
refund is spread over several payments, newest first.

**Removing one coverage** uses the same rule while the rest of the policy carries on. The unused premium
becomes a credit. If the policy is cancelled later, that money is not returned a second time
([`tests/removal.test.ts`](tests/removal.test.ts)).

**Earned premium** is the part for days already covered. The broker's policy page splits each
coverage into earned and not yet earned, using the same sums as cancellation, so "not yet earned" is
always what cancelling today would return.

**Ledger.** Each event is one balanced double entry, in whole cents. Postgres triggers refuse edits,
deletes and unbalanced entries ([`0001_ledger_rules.sql`](drizzle/0001_ledger_rules.sql)). The
balance is always the sum of the entries, never a stored number.

**Repeated events.** Provider event ids are unique, and each journal has a unique key naming the
real-world event. A payment cannot post twice, even if Stripe sends two different events about it. The same
goes for people: issuing, adding, correcting, removing, paying, cancelling or refunding twice at the same moment
only counts once ([`tests/twice.test.ts`](tests/twice.test.ts) and
[`tests/removal.test.ts`](tests/removal.test.ts)).

**Stripe check.** The broker's Stripe check page compares the cash in our ledger with Stripe's own
records, both ways: money we recorded that Stripe does not have, and money Stripe has that we did
not record. If a webhook was missed, one click records the result, using the same code the webhook
uses.

## What is live and what is simulated

| Part | Status |
| --- | --- |
| Card payments and refunds | **Live** in Stripe test mode, through Checkout and signed webhooks |
| Bank payments | **Live** in Stripe test mode, shown as pending until the bank confirms |
| Customer notices | **Live** through Resend, sent only to its test inboxes |
| Email delivery status | **Live** on the deployed app, through signed Resend webhooks |
| Rates, limits and coverages | Made up for this project |
| Dates in the seed data | Backdated so the scenario starts three weeks in |
| Customers | Fictional |

Without provider keys the app simulates payments and email, and says so in a banner. In production
it refuses to simulate payments unless `ALLOW_SIMULATED=1` is set.

## Assumptions

- One product: general liability, with four optional coverages.
- Cover starts and ends at 12:01 am, so the end date is not a covered day.
- A policy is in force when issued. Premium is due straight away, in full.
- "Today" is the date in San Francisco.
- A credit on an active policy stays on the account until the broker refunds it.

## Left out, and what I would build next

- Correcting a cancellation or removal date, or reinstating a cancelled policy.
- Taxes, fees and broker commission.
- Installments, claims and renewals.
- Bank payments that are returned after they were confirmed, and card disputes.
- Running the Stripe check automatically every day, with an alert if something does not match.

## Run it

Needs Node 22. No database or keys are needed locally.

```bash
npm install
npm run db:seed
npm run dev
```

`npm test` runs the tests. `npm run check` lints and type checks. To use real sandboxes, copy
`.env.example` to `.env.local` and fill it in. For a hosted database, run `npm run db:migrate`
before seeding.

`npm run live:reset` clears the live app and recreates the demo scenario, using the settings in
`.env.production.local`. `npm run db:reset` does the same locally; stop the dev server first.

## Where things are

| Path | What it holds |
| --- | --- |
| `src/domain` | Pure date, money and premium rules. The preview and the server share them. |
| `src/server/policy-service.ts` | Issue, add, correct, remove, cancel, refund a credit |
| `src/server/ledger.ts` | The only code that writes money |
| `src/server/payments.ts`, `refunds.ts` | Apply provider results safely |
| `src/server/stripe.ts`, `email.ts` | Stripe and Resend |
| `src/server/stripe-check.ts` | Compares our ledger with Stripe's records |
| `src/app` | Broker and policyholder screens, webhooks |
