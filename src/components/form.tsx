"use client";

import { type ReactNode, useActionState } from "react";
import type { FormState } from "@/app/actions";

type Action = (state: FormState, form: FormData) => Promise<FormState>;

export function FormMessage({ state }: { state: FormState }) {
  return (
    <p aria-live="polite" className={state.error ? "text-bad" : "text-brand"}>
      {state.error ?? state.done}
    </p>
  );
}

/** One button that runs an action on one policy and shows what happened. */
export function ActionButton({
  action,
  policyId,
  className = "btn btn-primary",
  busy,
  children,
}: {
  action: Action;
  policyId: string;
  className?: string;
  busy: string;
  children: ReactNode;
}) {
  const [state, run, pending] = useActionState(action, {});
  return (
    <form action={run}>
      <input type="hidden" name="policyId" value={policyId} />
      <button type="submit" className={className} disabled={pending}>
        {pending ? busy : children}
      </button>
      <FormMessage state={state} />
    </form>
  );
}
