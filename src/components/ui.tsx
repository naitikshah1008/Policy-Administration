import Link from "next/link";
import type { ReactNode } from "react";
import { formatCents } from "@/domain/money";
import type { PolicyStatus } from "@/server/queries";

const TONES = {
  good: "bg-brand-tint text-brand",
  wait: "bg-due-tint text-due",
  bad: "bg-bad-tint text-bad",
  plain: "bg-paper text-muted",
};

export function Badge({ tone, children }: { tone: keyof typeof TONES; children: ReactNode }) {
  return (
    <span
      className={`inline-block whitespace-nowrap rounded px-2 py-0.5 text-sm font-medium ${TONES[tone]}`}
    >
      {children}
    </span>
  );
}

const POLICY_STATUS: Record<PolicyStatus, [keyof typeof TONES, string]> = {
  active: ["good", "Active"],
  upcoming: ["plain", "Starts later"],
  expired: ["plain", "Expired"],
  cancelled: ["bad", "Cancelled"],
  cancelling: ["bad", "Cancellation scheduled"],
};

export function PolicyBadge({ status }: { status: PolicyStatus }) {
  const [tone, label] = POLICY_STATUS[status];
  return <Badge tone={tone}>{label}</Badge>;
}

const MONEY_STATUS: Record<string, [keyof typeof TONES, string]> = {
  open: ["plain", "Not finished"],
  pending: ["wait", "Pending"],
  succeeded: ["good", "Successful"],
  failed: ["bad", "Failed"],
  expired: ["plain", "Not completed"],
};

export function MoneyBadge({ status }: { status: string }) {
  const [tone, label] = MONEY_STATUS[status] ?? ["plain", status];
  return <Badge tone={tone}>{label}</Badge>;
}

export function Balance({ cents }: { cents: number }) {
  if (cents === 0) return <span className="text-muted">Nothing due</span>;
  return (
    <span className={`money font-medium ${cents > 0 ? "text-due" : "text-brand"}`}>
      {formatCents(Math.abs(cents))} {cents > 0 ? "due" : "credit"}
    </span>
  );
}

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="mb-3 inline-block text-sm underline underline-offset-2">
      <span aria-hidden="true">← </span>
      {children}
    </Link>
  );
}

export function Section({
  id,
  title,
  children,
}: {
  /** Set when something links straight to this section. */
  id?: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="mt-10 scroll-mt-6">
      <h2 className="mb-3 text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}
