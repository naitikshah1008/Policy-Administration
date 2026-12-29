import { and, eq, inArray, isNull } from "drizzle-orm";
import Stripe from "stripe";
import { formatCents } from "../domain/money";
import { RuleError } from "../domain/premium";
import { paymentProvider } from "./config";
import type { Db } from "./db";
import { handleOnce } from "./events";
import { receivableBalance } from "./ledger";
import { applyPaymentUpdate } from "./payments";
import { applyRefundUpdate } from "./refunds";
import { customers, payments, policies, refunds } from "./schema";

/** Matches nothing, for a Stripe record that does not carry one of our ids. */
const NO_RECORD = "00000000-0000-0000-0000-000000000000";

let client: Stripe | undefined;

export function stripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY ?? "";
  if (!/^(sk|rk)_test_/.test(key)) throw new Error("STRIPE_SECRET_KEY must be a test-mode key.");
  client ??= new Stripe(key);
  return client;
}

/** Opens a checkout for exactly what is due now and returns the URL to send the customer to. */
export async function startPayment(db: Db, policyId: string, origin: string): Promise<string> {
  const provider = paymentProvider();
  await closeUnfinishedCheckouts(db, policyId);

  const { payment, policy, customer } = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ policy: policies, customer: customers })
      .from(policies)
      .innerJoin(customers, eq(policies.customerId, customers.id))
      .where(eq(policies.id, policyId))
      .for("update", { of: policies });
    if (!row) throw new RuleError("Policy not found.");
    const active = await tx
      .select({ status: payments.status })
      .from(payments)
      .where(and(eq(payments.policyId, policyId), inArray(payments.status, ["open", "pending"])));
    if (active.length > 0) throw new RuleError("A payment for this policy is already in progress.");
    const due = await receivableBalance(tx, policyId);
    if (due <= 0) throw new RuleError("There is nothing to pay on this policy.");
    if (due < 50) throw new RuleError("Card payments must be at least $0.50.");
    const [created] = await tx
      .insert(payments)
      .values({ policyId, amountCents: due, status: "open", provider })
      .returning();
    if (!created) throw new Error("Payment was not written");
    return { payment: created, ...row };
  });

  const back = `${origin}/account/policies/${policyId}`;
  if (provider === "simulated") return `${origin}/simulated-checkout/${payment.id}`;

  try {
    const stripeCustomerId = await ensureStripeCustomer(db, customer);
    const metadata = { paymentId: payment.id, policyId, policyNumber: policy.number };
    const session = await stripe().checkout.sessions.create(
      {
        mode: "payment",
        customer: stripeCustomerId,
        // Stripe drops any of these not enabled in the dashboard.
        allowed_payment_method_types: ["card", "us_bank_account"],
        // Link asks for a phone number and adds Klarna, neither of which we need.
        wallet_options: { link: { display: "never" } },
        branding_settings: { display_name: "Policy Desk" },
        client_reference_id: payment.id,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: "usd",
              unit_amount: payment.amountCents,
              product_data: { name: `Premium due on policy ${policy.number}` },
            },
          },
        ],
        metadata,
        payment_intent_data: { metadata },
        success_url: `${back}?payment=${payment.id}`,
        cancel_url: back,
      },
      { idempotencyKey: `checkout-${payment.id}` },
    );
    if (!session.url) throw new Error("Stripe did not return a checkout URL");
    await db
      .update(payments)
      .set({ checkoutSessionId: session.id })
      .where(eq(payments.id, payment.id));
    return session.url;
  } catch (error) {
    await db.transaction((tx) =>
      applyPaymentUpdate(tx, {
        paymentId: payment.id,
        status: "failed",
        failureMessage: "Checkout could not be opened",
      }),
    );
    throw error;
  }
}

export async function ensureStripeCustomer(
  db: Db,
  customer: typeof customers.$inferSelect,
): Promise<string> {
  if (customer.stripeCustomerId) return customer.stripeCustomerId;
  const created = await stripe().customers.create(
    { name: customer.name, email: customer.email, metadata: { customerId: customer.id } },
    { idempotencyKey: `customer-${customer.id}` },
  );
  await db
    .update(customers)
    .set({ stripeCustomerId: created.id })
    .where(eq(customers.id, customer.id));
  return created.id;
}

/** The amount due may have changed, so an abandoned checkout is closed rather than reused. */
async function closeUnfinishedCheckouts(db: Db, policyId: string): Promise<void> {
  const rows = await db
    .select()
    .from(payments)
    .where(and(eq(payments.policyId, policyId), inArray(payments.status, ["open", "failed"])));
  for (const row of rows) {
    if (row.provider === "stripe" && row.checkoutSessionId) {
      const session = await stripe().checkout.sessions.retrieve(row.checkoutSessionId);
      if (session.status === "open") await stripe().checkout.sessions.expire(session.id);
      else await syncCheckout(db, row.id);
    }
    await db.transaction((tx) => applyPaymentUpdate(tx, { paymentId: row.id, status: "expired" }));
  }
}

function sessionResult(session: Stripe.Checkout.Session) {
  return {
    paymentId: session.client_reference_id ?? "",
    amountCents: session.amount_total ?? undefined,
    paymentIntentId:
      typeof session.payment_intent === "string"
        ? session.payment_intent
        : (session.payment_intent?.id ?? null),
  };
}

/** Asks Stripe directly, so the customer sees the result even if the webhook is late. */
export async function syncCheckout(db: Db, paymentId: string): Promise<void> {
  const [payment] = await db.select().from(payments).where(eq(payments.id, paymentId));
  if (payment?.provider !== "stripe" || !payment.checkoutSessionId) return;
  if (payment.status === "succeeded") return;
  const session = await stripe().checkout.sessions.retrieve(payment.checkoutSessionId);
  if (session.status !== "complete") return;
  await db.transaction((tx) =>
    applyPaymentUpdate(tx, {
      ...sessionResult(session),
      status: session.payment_status === "paid" ? "succeeded" : "pending",
    }),
  );
}

export async function handleStripeEvent(db: Db, event: Stripe.Event) {
  return handleOnce(
    db,
    { id: event.id, provider: "stripe", type: event.type, payload: event.data.object },
    async (tx) => {
      switch (event.type) {
        case "checkout.session.completed":
        case "checkout.session.async_payment_succeeded":
        case "checkout.session.async_payment_failed":
        case "checkout.session.expired": {
          const session = event.data.object;
          if (!session.client_reference_id) {
            return { outcome: "Ignored: not ours", objectId: session.id };
          }
          const status =
            event.type === "checkout.session.expired"
              ? "expired"
              : event.type === "checkout.session.async_payment_failed"
                ? "failed"
                : session.payment_status === "paid"
                  ? "succeeded"
                  : "pending";
          return {
            outcome: await applyPaymentUpdate(tx, {
              ...sessionResult(session),
              status,
              failureMessage: status === "failed" ? "The bank rejected the payment" : undefined,
            }),
            policyId: session.metadata?.policyId,
            objectId: session.id,
          };
        }
        case "payment_intent.succeeded":
        case "payment_intent.payment_failed": {
          const intent = event.data.object;
          if (!intent.metadata.paymentId)
            return { outcome: "Ignored: not ours", objectId: intent.id };
          return {
            outcome: await applyStripePayment(tx, intent),
            policyId: intent.metadata.policyId,
            objectId: intent.id,
          };
        }
        case "refund.created":
        case "refund.updated":
        case "refund.failed": {
          const refund = event.data.object;
          return {
            outcome: await applyStripeRefund(tx, refund),
            policyId: refund.metadata?.policyId,
            objectId: refund.id,
          };
        }
        default:
          return { outcome: "Ignored: not used by this app" };
      }
    },
  );
}

export function applyStripePayment(tx: Db, intent: Stripe.PaymentIntent): Promise<string> {
  const succeeded = intent.status === "succeeded";
  return applyPaymentUpdate(tx, {
    paymentId: intent.metadata.paymentId ?? NO_RECORD,
    status: succeeded ? "succeeded" : intent.status === "processing" ? "pending" : "failed",
    amountCents: succeeded ? intent.amount_received : undefined,
    paymentIntentId: intent.id,
    failureMessage: intent.last_payment_error?.message,
  });
}

export function applyStripeRefund(tx: Db, refund: Stripe.Refund): Promise<string> {
  const failed = refund.status === "failed" || refund.status === "canceled";
  return applyRefundUpdate(tx, {
    refundId: refund.metadata?.refundId ?? NO_RECORD,
    status: failed ? "failed" : refund.status === "succeeded" ? "succeeded" : "pending",
    providerRefundId: refund.id,
    failureMessage: refund.failure_reason ?? undefined,
  });
}

/**
 * Sends refunds that are recorded but not yet with the provider. The idempotency
 * key is our refund id, so retrying after a crash cannot refund twice.
 */
export async function sendPendingRefunds(db: Db, policyId: string): Promise<void> {
  const rows = await db
    .select({ refund: refunds, payment: payments })
    .from(refunds)
    .innerJoin(payments, eq(refunds.paymentId, payments.id))
    .where(and(eq(refunds.policyId, policyId), eq(refunds.status, "pending")));
  for (const { refund, payment } of rows) {
    if (refund.providerRefundId) continue;
    if (payment.provider === "simulated") {
      await db.transaction((tx) =>
        applyRefundUpdate(tx, {
          refundId: refund.id,
          status: "succeeded",
          providerRefundId: `sim_re_${refund.id.slice(0, 8)}`,
        }),
      );
      continue;
    }
    try {
      const sent = await stripe().refunds.create(
        {
          payment_intent: payment.paymentIntentId ?? "",
          amount: refund.amountCents,
          metadata: { refundId: refund.id, policyId },
        },
        { idempotencyKey: `refund-${refund.id}` },
      );
      await db.transaction((tx) => applyStripeRefund(tx, sent));
    } catch (error) {
      console.error(`Refund ${refund.id} for ${formatCents(refund.amountCents)} not sent`, error);
      await db
        .update(refunds)
        .set({ failureMessage: "Not sent yet. It will be retried." })
        .where(and(eq(refunds.id, refund.id), isNull(refunds.providerRefundId)));
    }
  }
}
