import { Resend } from "resend";
import { getDb } from "@/server/db";
import { handleResendEvent } from "@/server/email";

export async function POST(request: Request) {
  const webhookSecret = process.env.RESEND_WEBHOOK_SECRET;
  if (!webhookSecret) return new Response("Webhook secret is not set", { status: 500 });
  const id = request.headers.get("svix-id") ?? "";
  const payload = await request.text();
  let event: ReturnType<Resend["webhooks"]["verify"]>;
  try {
    event = new Resend(process.env.RESEND_API_KEY).webhooks.verify({
      payload,
      headers: {
        id,
        timestamp: request.headers.get("svix-timestamp") ?? "",
        signature: request.headers.get("svix-signature") ?? "",
      },
      webhookSecret,
    });
  } catch {
    return new Response("Invalid signature", { status: 400 });
  }
  return Response.json(await handleResendEvent(await getDb(), id, event));
}
