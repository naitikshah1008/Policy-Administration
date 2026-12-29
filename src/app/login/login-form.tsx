"use client";

import { useActionState, useState } from "react";
import { signIn } from "@/app/actions";
import { FormMessage } from "@/components/form";
import { DEMO_BROKER, DEMO_PASSWORD, DEMO_POLICYHOLDERS } from "@/domain/demo";

export function LoginForm() {
  const [state, run, pending] = useActionState(signIn, {});
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const fill = (account: { email: string }) => () => {
    setEmail(account.email);
    setPassword(DEMO_PASSWORD);
  };
  return (
    <>
      <form action={run} className="card space-y-4 p-5">
        <div>
          <label className="label" htmlFor="email">
            Email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="username"
            required
            className="field"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div>
          <label className="label" htmlFor="password">
            Password
          </label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            className="field"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <button type="submit" className="btn btn-primary w-full" disabled={pending}>
          {pending ? "Signing in…" : "Sign in"}
        </button>
        <FormMessage state={state} />
      </form>
      <p className="mb-2 mt-6 text-sm text-muted">Fill in a demo broker:</p>
      <button type="button" className="btn btn-quiet w-full" onClick={fill(DEMO_BROKER)}>
        {DEMO_BROKER.name}
      </button>
      <p className="mb-2 mt-5 text-sm text-muted">Or a demo policyholder:</p>
      <div className="grid gap-2">
        {DEMO_POLICYHOLDERS.map((p) => (
          <button key={p.email} type="button" className="btn btn-quiet" onClick={fill(p)}>
            {p.business}
          </button>
        ))}
      </div>
    </>
  );
}
