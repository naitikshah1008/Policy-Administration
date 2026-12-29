"use client";

import { useActionState } from "react";
import { updateFromStripeAction } from "@/app/actions";
import { FormMessage } from "@/components/form";

export function UpdateButton({ stripeId }: { stripeId: string }) {
  const [state, run, pending] = useActionState(updateFromStripeAction, {});
  return (
    <form action={run}>
      <input type="hidden" name="stripeId" value={stripeId} />
      <button type="submit" className="btn btn-quiet" disabled={pending}>
        {pending ? "Updating…" : "Update from Stripe"}
      </button>
      {state.error && <FormMessage state={state} />}
    </form>
  );
}
