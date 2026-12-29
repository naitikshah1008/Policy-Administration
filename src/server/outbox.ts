import type { Db } from "./db";
import { sendQueuedNotices } from "./email";
import { sendPendingRefunds } from "./stripe";

/**
 * Outside calls happen after our transaction commits, never inside it. Anything
 * left unsent stays recorded as pending and goes out on the next call.
 */
export async function flushOutbox(db: Db, policyId: string): Promise<void> {
  await sendPendingRefunds(db, policyId);
  await sendQueuedNotices(db, policyId);
}
