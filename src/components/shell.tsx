import Link from "next/link";
import type { ReactNode } from "react";
import { signOut } from "@/app/actions";
import { emailProvider, paymentProvider } from "@/server/config";

export function Shell({
  user,
  children,
}: {
  user: { name: string; role: "broker" | "policyholder" };
  children: ReactNode;
}) {
  const broker = user.role === "broker";
  const simulated = [
    paymentProvider() === "simulated" && "Payments",
    emailProvider() === "simulated" && "Emails",
  ].filter(Boolean);
  return (
    <>
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
          <Link href="/" className="text-lg font-semibold tracking-tight text-brand">
            Policy Desk
          </Link>
          {broker && (
            <nav className="flex gap-4 text-sm">
              <Link className="hover:underline" href="/broker">
                Policies
              </Link>
              <Link className="hover:underline" href="/broker/stripe-check">
                Stripe check
              </Link>
              <Link className="hover:underline" href="/broker/events">
                Stripe and Resend log
              </Link>
            </nav>
          )}
          <div className="ml-auto flex items-center gap-4 text-sm">
            <span className="text-muted">
              {user.name} · {broker ? "Broker" : "Policyholder"}
            </span>
            <form action={signOut}>
              <button type="submit" className="underline underline-offset-2 hover:text-brand">
                Sign out
              </button>
            </form>
          </div>
        </div>
        {simulated.length > 0 && (
          <p className="bg-due-tint px-4 py-1.5 text-center text-sm text-due">
            {simulated.join(" and ")} are simulated here. No provider is connected.
          </p>
        )}
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">{children}</main>
    </>
  );
}
