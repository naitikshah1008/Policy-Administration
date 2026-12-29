import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import Stripe from "stripe";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type Db, openLocalDb } from "@/server/db";
import { receivableBalance } from "@/server/ledger";
import { cancelPolicy, issuePolicy } from "@/server/policy-service";
import { customers, notices, payments, providerEvents, refunds } from "@/server/schema";

const STRIPE_SECRET = "whsec_test";
const RESEND_SECRET = `whsec_${Buffer.from("resend-test-secret").toString("base64")}`;
let db: Db;
let policyId: string;
let paymentId: string;
let n = 0;

beforeAll(async () => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_not_real");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", STRIPE_SECRET);
  vi.stubEnv("RESEND_WEBHOOK_SECRET", RESEND_SECRET);
  vi.stubEnv("RESEND_API_KEY", "");
  db = await openLocalDb();
  (globalThis as unknown as { appDb: Promise<Db> }).appDb = Promise.resolve(db);
});

beforeEach(async () => {
  const [customer] = await db
    .insert(customers)
    .values({ name: "Test Co", contactName: "Pat", email: "pat@example.com" })
    .returning();
  policyId = await issuePolicy(
    db,
    { name: "Broker" },
    {
      customerId: customer?.id ?? "",
      limit: "1m-2m",
      startDate: "2027-01-01",
      endDate: "2028-01-01",
      annualCents: 730_000,
    },
  );
  const [payment] = await db
    .insert(payments)
    .values({ policyId, amountCents: 730_000, status: "open", provider: "stripe" })
    .returning();
  paymentId = payment?.id ?? "";
});

async function send(type: string, object: object, options: { id?: string; secret?: string } = {}) {
  const { POST } = await import("@/app/api/webhooks/stripe/route");
  const id = options.id ?? `evt_${++n}`;
  const payload = JSON.stringify({ id, object: "event", type, data: { object } });
  const signature = await new Stripe("sk_test_not_real").webhooks.generateTestHeaderStringAsync({
    payload,
    secret: options.secret ?? STRIPE_SECRET,
  });
  return POST(
    new Request("http://localhost/api/webhooks/stripe", {
      method: "POST",
      body: payload,
      headers: { "stripe-signature": signature },
    }),
  );
}

const session = (payment_status: "paid" | "unpaid", amount_total = 730_000) => ({
  id: `cs_${paymentId}`,
  client_reference_id: paymentId,
  payment_status,
  amount_total,
  payment_intent: `pi_${paymentId}`,
  metadata: { policyId },
});
const paymentStatus = async () =>
  (await db.select().from(payments).where(eq(payments.id, paymentId)))[0]?.status;

describe("Stripe webhook", () => {
  it("rejects a bad signature and changes nothing", async () => {
    const response = await send("checkout.session.completed", session("paid"), {
      secret: "whsec_x",
    });
    expect(response.status).toBe(400);
    expect(await receivableBalance(db, policyId)).toBe(730_000);
  });

  it("posts a card payment once, however often it is delivered", async () => {
    const id = "evt_repeat";
    for (let i = 0; i < 3; i++) await send("checkout.session.completed", session("paid"), { id });
    // A different event about the same payment must not post it again either.
    await send("payment_intent.succeeded", {
      id: `pi_${paymentId}`,
      status: "succeeded",
      amount_received: 730_000,
      metadata: { paymentId, policyId },
    });
    expect(await receivableBalance(db, policyId)).toBe(0);
    const [event] = await db.select().from(providerEvents).where(eq(providerEvents.id, id));
    expect(event?.deliveries).toBe(3);
  });

  it("holds a bank payment as pending until it is confirmed", async () => {
    await send("checkout.session.completed", session("unpaid"));
    expect(await paymentStatus()).toBe("pending");
    expect(await receivableBalance(db, policyId)).toBe(730_000);
    await send("checkout.session.async_payment_succeeded", session("paid"));
    expect(await paymentStatus()).toBe("succeeded");
    expect(await receivableBalance(db, policyId)).toBe(0);
  });

  it("copes with events arriving out of order", async () => {
    await send("checkout.session.async_payment_succeeded", session("paid"));
    await send("checkout.session.completed", session("unpaid"));
    expect(await paymentStatus()).toBe("succeeded");
    expect(await receivableBalance(db, policyId)).toBe(0);
  });

  it("marks a rejected bank payment as failed and keeps the balance due", async () => {
    await send("checkout.session.completed", session("unpaid"));
    await send("checkout.session.async_payment_failed", session("unpaid"));
    expect(await paymentStatus()).toBe("failed");
    expect(await receivableBalance(db, policyId)).toBe(730_000);
  });

  it("refuses an amount that is not ours, and lets Stripe retry", async () => {
    const id = "evt_wrong_amount";
    await expect(send("checkout.session.completed", session("paid", 1), { id })).rejects.toThrow(
      "does not match",
    );
    expect(await receivableBalance(db, policyId)).toBe(730_000);
    expect(await db.select().from(providerEvents).where(eq(providerEvents.id, id))).toHaveLength(0);
  });

  it("accepts and ignores events about another copy of the app", async () => {
    const elsewhere = "11111111-1111-4111-8111-111111111111";
    const foreign = {
      ...session("paid"),
      client_reference_id: elsewhere,
      metadata: { policyId: elsewhere },
    };
    expect((await send("checkout.session.completed", foreign)).status).toBe(200);
    const noReference = { ...session("paid"), client_reference_id: null, metadata: {} };
    expect((await send("checkout.session.completed", noReference)).status).toBe(200);
    expect(await receivableBalance(db, policyId)).toBe(730_000);
  });

  it("settles a refund once", async () => {
    await send("checkout.session.completed", session("paid"));
    await cancelPolicy(
      db,
      { name: "Broker" },
      { policyId, effectiveDate: "2027-01-01", reason: "Test" },
    );
    const [refund] = await db.select().from(refunds).where(eq(refunds.policyId, policyId));
    // Mark it as sent so the webhook does not call Stripe.
    await db
      .update(refunds)
      .set({ providerRefundId: "re_1" })
      .where(eq(refunds.id, refund?.id ?? ""));
    const object = {
      id: "re_1",
      status: "succeeded",
      metadata: { refundId: refund?.id, policyId },
    };
    await send("refund.updated", object);
    await send("refund.updated", object);
    const [after] = await db.select().from(refunds).where(eq(refunds.policyId, policyId));
    expect(after?.status).toBe("succeeded");
    expect(await receivableBalance(db, policyId)).toBe(0);
  });
});

describe("Resend webhook", () => {
  it("verifies the signature and records delivery", async () => {
    const { POST } = await import("@/app/api/webhooks/resend/route");
    vi.stubEnv("RESEND_API_KEY", "re_not_real");
    const [notice] = await db.select().from(notices).where(eq(notices.policyId, policyId));
    await db
      .update(notices)
      .set({ status: "sent", providerId: "email_1" })
      .where(eq(notices.id, notice?.id ?? ""));
    const body = JSON.stringify({ type: "email.delivered", data: { email_id: "email_1" } });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", Buffer.from(RESEND_SECRET.slice(6), "base64"))
      .update(`msg_1.${timestamp}.${body}`)
      .digest("base64");
    const call = (sig: string) =>
      POST(
        new Request("http://localhost/api/webhooks/resend", {
          method: "POST",
          body,
          headers: { "svix-id": "msg_1", "svix-timestamp": timestamp, "svix-signature": sig },
        }),
      );
    expect((await call("v1,bm90LXJlYWw=")).status).toBe(400);
    expect((await call(`v1,${signature}`)).status).toBe(200);
    const [after] = await db
      .select()
      .from(notices)
      .where(eq(notices.id, notice?.id ?? ""));
    expect(after?.status).toBe("delivered");
    vi.stubEnv("RESEND_API_KEY", "");
  });
});
