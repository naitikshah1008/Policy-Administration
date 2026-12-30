import { and, eq } from "drizzle-orm";
import { Resend } from "resend";
import { appUrl, emailProvider } from "./config";
import type { Db } from "./db";
import { handleOnce } from "./events";
import { customers, notices, policies } from "./schema";

/**
 * Customers are fictional, so mail only ever goes to Resend's test inboxes.
 * An address starting with "bounced" exercises the failure path.
 */
export function sandboxInbox(recipient: string): string {
  return recipient.toLowerCase().startsWith("bounced")
    ? "bounced@resend.dev"
    : "delivered@resend.dev";
}

/** Wraps the message shown in the app in what an email needs to stand on its own. */
export function emailText(input: {
  contactName: string;
  body: string;
  policyId: string;
  policyNumber: string;
  appUrl?: string;
}): string {
  const firstName = input.contactName.trim().split(/\s+/)[0];
  return [
    firstName ? `Hi ${firstName},` : "Hello,",
    input.body,
    ...(input.appUrl
      ? [`Sign in to see the details: ${input.appUrl}/account/policies/${input.policyId}`]
      : []),
    `Policy Desk\nPolicy number: ${input.policyNumber}`,
  ].join("\n\n");
}

export async function sendQueuedNotices(db: Db, policyId: string): Promise<void> {
  const queued = await db
    .select()
    .from(notices)
    .where(and(eq(notices.policyId, policyId), eq(notices.status, "queued")));
  if (queued.length === 0) return;
  if (emailProvider() === "simulated") {
    await db
      .update(notices)
      .set({ status: "simulated" })
      .where(and(eq(notices.policyId, policyId), eq(notices.status, "queued")));
    return;
  }
  const [policy] = await db
    .select({ number: policies.number, contactName: customers.contactName })
    .from(policies)
    .innerJoin(customers, eq(policies.customerId, customers.id))
    .where(eq(policies.id, policyId));
  if (!policy) throw new Error("Policy has no customer");
  const resend = new Resend(process.env.RESEND_API_KEY);
  for (const notice of queued) {
    // The customer's change is already saved. A mail failure must not undo it.
    const { data, error } = await resend.emails
      .send(
        {
          from: process.env.RESEND_FROM ?? "Policy Desk <onboarding@resend.dev>",
          to: sandboxInbox(notice.recipient),
          subject: notice.subject,
          text: emailText({
            contactName: policy.contactName,
            body: notice.body,
            policyId,
            policyNumber: policy.number,
            appUrl: appUrl(),
          }),
        },
        { idempotencyKey: `notice-${notice.id}` },
      )
      .catch((cause: unknown) => ({ data: null, error: cause }));
    // A page and a webhook can both be sending this notice. The other one has it.
    if ((error as { name?: string } | null)?.name === "concurrent_idempotent_requests") continue;
    if (error) console.error(`Notice ${notice.id} not sent`, error);
    // Only from "queued", so a slower duplicate cannot overwrite a later status.
    await db
      .update(notices)
      .set(data ? { status: "sent", providerId: data.id } : { status: "failed" })
      .where(and(eq(notices.id, notice.id), eq(notices.status, "queued")));
  }
}

/** Puts failed notices back in the queue so the next send includes them. */
export async function requeueFailedNotices(db: Db, policyId: string): Promise<void> {
  await db
    .update(notices)
    .set({ status: "queued" })
    .where(and(eq(notices.policyId, policyId), eq(notices.status, "failed")));
}

const STATUS_BY_EVENT: Record<string, "delivered" | "bounced" | "failed"> = {
  "email.delivered": "delivered",
  "email.bounced": "bounced",
  "email.failed": "failed",
};

export async function handleResendEvent(
  db: Db,
  eventId: string,
  event: { type: string; data: unknown },
) {
  const emailId = (event.data as { email_id?: string }).email_id;
  return handleOnce(
    db,
    { id: eventId, provider: "resend", type: event.type, payload: event.data },
    async (tx) => {
      const status = STATUS_BY_EVENT[event.type];
      if (!emailId) return { outcome: "Ignored: not an email event" };
      const [notice] = await tx.select().from(notices).where(eq(notices.providerId, emailId));
      if (!notice) return { outcome: "Ignored: unknown email", objectId: emailId };
      const ref = { policyId: notice.policyId, objectId: emailId };
      if (!status) return { ...ref, outcome: "Recorded, no status change" };
      await tx.update(notices).set({ status }).where(eq(notices.id, notice.id));
      return { ...ref, outcome: `Notice ${status}` };
    },
  );
}
