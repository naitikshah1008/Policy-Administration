import { asc } from "drizzle-orm";
import { Shell } from "@/components/shell";
import { businessToday } from "@/domain/dates";
import { requireBroker } from "@/server/auth";
import { getDb } from "@/server/db";
import { customers } from "@/server/schema";
import { IssueForms } from "./issue-forms";

export default async function NewPolicy() {
  const user = await requireBroker();
  const db = await getDb();
  const rows = await db
    .select({ id: customers.id, name: customers.name })
    .from(customers)
    .orderBy(asc(customers.name));
  return (
    <Shell user={user}>
      <h1 className="mb-6 text-2xl font-semibold tracking-tight">Issue a policy</h1>
      <IssueForms customers={rows} today={businessToday()} firstRequestId={crypto.randomUUID()} />
    </Shell>
  );
}
