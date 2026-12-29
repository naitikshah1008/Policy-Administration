import { getDb } from "@/server/db";
import { flushOutbox } from "@/server/outbox";
import { handleStripeEvent, stripe } from "@/server/stripe";

export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return new Response("Webhook secret is not set", { status: 500 });
  const body = await request.text();
  let event: Awaited<ReturnType<ReturnType<typeof stripe>["webhooks"]["constructEventAsync"]>>;
  try {
    event = await stripe().webhooks.constructEventAsync(
      body,
      request.headers.get("stripe-signature") ?? "",
      secret,
    );
  } catch {
    return new Response("Invalid signature", { status: 400 });
  }
  const db = await getDb();
  const result = await handleStripeEvent(db, event);
  const object = event.data.object as { metadata?: { policyId?: string } | null };
  if (!result.duplicate && object.metadata?.policyId)
    await flushOutbox(db, object.metadata.policyId);
  return Response.json(result);
}
