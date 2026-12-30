import { eq } from "drizzle-orm";
import type { Db } from "./db";
import { customers, notices, policies } from "./schema";

/**
 * The subject names the business, which the customer will recognise. The body is also shown in the
 * app, so the greeting, link and sign-off are added only when the email is sent.
 * Written in the same transaction as the change it describes, then sent after commit.
 */
export async function queueNotice(
  tx: Db,
  input: { policyId: string; actionId?: string; event: string; body: string; now: Date },
): Promise<void> {
  const [row] = await tx
    .select({ email: customers.email, business: customers.name })
    .from(policies)
    .innerJoin(customers, eq(policies.customerId, customers.id))
    .where(eq(policies.id, input.policyId));
  if (!row) throw new Error("Policy has no customer");
  await tx.insert(notices).values({
    policyId: input.policyId,
    actionId: input.actionId,
    recipient: row.email,
    subject: `Your ${row.business} policy: ${input.event}`,
    body: input.body,
    status: "queued",
    createdAt: input.now,
  });
}
