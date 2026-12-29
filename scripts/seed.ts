import "./env";
import { eq, sql } from "drizzle-orm";
import { addDays, addYear, businessToday } from "../src/domain/dates";
import { DEMO_BROKER, DEMO_PASSWORD, DEMO_POLICYHOLDERS } from "../src/domain/demo";
import { ADD_ON_COVERAGES } from "../src/domain/premium";
import { paymentProvider } from "../src/server/config";
import { type Db, getDb } from "../src/server/db";
import { receivableBalance } from "../src/server/ledger";
import { flushOutbox } from "../src/server/outbox";
import { hashPassword } from "../src/server/passwords";
import { applyPaymentUpdate } from "../src/server/payments";
import { addCoverage, issuePolicy } from "../src/server/policy-service";
import { customers, payments, users } from "../src/server/schema";
import { ensureStripeCustomer, stripe } from "../src/server/stripe";

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

/** Pays the full balance. With a Stripe key this is a real test-mode payment, so it can be refunded. */
async function payBalance(db: Db, policyId: string, customerId: string, now: Date) {
  const amountCents = await receivableBalance(db, policyId);
  const provider = paymentProvider();
  const [payment] = await db
    .insert(payments)
    .values({ policyId, amountCents, status: "open", provider, createdAt: now, updatedAt: now })
    .returning();
  const [customer] = await db.select().from(customers).where(eq(customers.id, customerId));
  if (!payment || !customer) throw new Error("Seed payment was not written");
  let paymentIntentId = `sim_pi_${payment.id.slice(0, 8)}`;
  if (provider === "stripe") {
    const intent = await stripe().paymentIntents.create({
      amount: amountCents,
      currency: "usd",
      customer: await ensureStripeCustomer(db, customer),
      payment_method: "pm_card_visa",
      confirm: true,
      automatic_payment_methods: { enabled: true, allow_redirects: "never" },
      metadata: { paymentId: payment.id, policyId },
    });
    if (intent.status !== "succeeded") throw new Error(`Seed payment is ${intent.status}`);
    paymentIntentId = intent.id;
  }
  await db.transaction((tx) =>
    applyPaymentUpdate(tx, {
      paymentId: payment.id,
      status: "succeeded",
      amountCents,
      paymentIntentId,
      now,
    }),
  );
}

const db = await getDb();
if (process.argv.includes("--reset")) {
  // Clears every policy, payment and customer in this database, then starts the demo again.
  await db.execute(sql`truncate table users, customers, policies, provider_events cascade`);
  console.log("Old data cleared.");
}
const [existing] = await db.select().from(users).where(eq(users.email, DEMO_BROKER.email));
if (existing) {
  console.log("Demo data is already there. Nothing changed.");
  process.exit(0);
}

const passwordHash = hashPassword(DEMO_PASSWORD);
await db.insert(users).values({ ...DEMO_BROKER, role: "broker", passwordHash });

// The scenario in the brief, up to the point where the broker finds the mistake:
// policy and extra coverage both paid, the coverage recorded three weeks ago.
// The newest policy is listed first, so the first customer is created last.
const today = businessToday();
const startDate = addDays(today, -90);
for (const person of DEMO_POLICYHOLDERS.toReversed()) {
  const [customer] = await db
    .insert(customers)
    .values({ name: person.business, contactName: person.name, email: person.email })
    .returning();
  if (!customer) throw new Error("Seed customer was not written");
  await db.insert(users).values({
    email: person.email,
    name: person.name,
    role: "policyholder",
    customerId: customer.id,
    passwordHash,
  });
  const policyId = await issuePolicy(
    db,
    DEMO_BROKER,
    {
      customerId: customer.id,
      limit: "1m-2m",
      startDate,
      endDate: addYear(startDate),
      annualCents: 730_000,
    },
    daysAgo(90),
  );
  await payBalance(db, policyId, customer.id, daysAgo(89));
  await addCoverage(
    db,
    DEMO_BROKER,
    {
      policyId,
      code: "liquor",
      annualCents: ADD_ON_COVERAGES.liquor.annualCents,
      effectiveFrom: addDays(today, -21),
    },
    daysAgo(21),
  );
  await payBalance(db, policyId, customer.id, daysAgo(20));
  await flushOutbox(db, policyId);
  console.log(`Created ${person.business}.`);
}
console.log(`Demo data created. Payments: ${paymentProvider()}.`);
process.exit(0);
