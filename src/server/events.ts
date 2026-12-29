import { eq, sql } from "drizzle-orm";
import type { Db } from "./db";
import { providerEvents } from "./schema";

/**
 * Handles a provider event at most once. The event row and its effects commit
 * together: a failure rolls both back so the provider's retry can succeed, and
 * a repeat only raises the delivery count.
 */
export async function handleOnce(
  db: Db,
  event: Pick<typeof providerEvents.$inferInsert, "id" | "provider" | "type" | "payload">,
  apply: (tx: Db) => Promise<{ outcome: string; policyId?: string; objectId?: string }>,
): Promise<{ duplicate: boolean; outcome: string }> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(providerEvents)
      .values({ ...event, outcome: "processing" })
      .onConflictDoUpdate({
        target: providerEvents.id,
        set: { deliveries: sql`${providerEvents.deliveries} + 1` },
      })
      .returning({ deliveries: providerEvents.deliveries, outcome: providerEvents.outcome });
    if (row && row.deliveries > 1) return { duplicate: true, outcome: row.outcome };
    const result = await apply(tx);
    await tx.update(providerEvents).set(result).where(eq(providerEvents.id, event.id));
    return { duplicate: false, outcome: result.outcome };
  });
}
