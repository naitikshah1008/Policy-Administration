import { eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { formatCents } from "@/domain/money";
import { requireOwnPolicy, requirePolicyholder } from "@/server/auth";
import { paymentProvider } from "@/server/config";
import { getDb } from "@/server/db";
import { handleOnce } from "@/server/events";
import { flushOutbox } from "@/server/outbox";
import { applyPaymentUpdate } from "@/server/payments";
import { payments } from "@/server/schema";

const OUTCOMES = {
  succeeded: "Payment succeeds",
  pending: "Bank payment, still pending",
  failed: "Payment is declined",
} as const;

async function load(id: string) {
  if (paymentProvider() !== "simulated") notFound();
  await requirePolicyholder();
  const db = await getDb();
  const [payment] = await db.select().from(payments).where(eq(payments.id, id));
  if (payment?.provider !== "simulated") notFound();
  await requireOwnPolicy(payment.policyId);
  return { db, payment };
}

/** Stands in for Stripe when no key is set. Never reachable once Stripe is connected. */
export default async function SimulatedCheckout({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { payment } = await load(id);

  async function finish(form: FormData) {
    "use server";
    const { db, payment } = await load(id);
    const status = String(form.get("status")) as keyof typeof OUTCOMES;
    if (!(status in OUTCOMES)) return;
    await handleOnce(
      db,
      { id: `sim_${id}_${status}`, provider: "simulated", type: `payment.${status}`, payload: {} },
      async (tx) => ({
        outcome: await applyPaymentUpdate(tx, {
          paymentId: id,
          status,
          paymentIntentId: `sim_pi_${id.slice(0, 8)}`,
          failureMessage: status === "failed" ? "Simulated decline" : undefined,
        }),
        policyId: payment.policyId,
        objectId: id,
      }),
    );
    await flushOutbox(db, payment.policyId);
    redirect(`/account/policies/${payment.policyId}`);
  }

  return (
    <main className="mx-auto grid min-h-dvh max-w-sm content-center px-4">
      <h1 className="text-xl font-semibold">Simulated checkout</h1>
      <p className="mb-5 mt-1 text-muted">
        No payment provider is connected. Choose how this {formatCents(payment.amountCents)} payment
        turns out.
      </p>
      <form action={finish} className="grid gap-3">
        {Object.entries(OUTCOMES).map(([status, label]) => (
          <button key={status} name="status" value={status} type="submit" className="btn btn-quiet">
            {label}
          </button>
        ))}
      </form>
    </main>
  );
}
