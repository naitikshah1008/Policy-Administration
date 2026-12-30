"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/broker", label: "Policies" },
  { href: "/broker/stripe-check", label: "Stripe check" },
  { href: "/broker/events", label: "Stripe and Resend log" },
];

export function BrokerNav() {
  const pathname = usePathname();
  // Every page about a policy belongs under Policies.
  const current = pathname.startsWith("/broker/policies") ? "/broker" : pathname;
  return (
    <nav aria-label="Main" className="flex flex-wrap gap-x-1 text-sm">
      {LINKS.map(({ href, label }) => (
        <Link
          key={href}
          href={href}
          aria-current={href === current ? "page" : undefined}
          className={`rounded-md px-2.5 py-1.5 ${href === current ? "bg-brand-tint font-medium text-brand" : "hover:bg-paper"}`}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
