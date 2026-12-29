import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getDb } from "./db";
import { policies, users } from "./schema";

const COOKIE = "session";
const MAX_AGE = 60 * 60 * 24 * 7;

function sign(value: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret && process.env.NODE_ENV === "production")
    throw new Error("SESSION_SECRET is not set.");
  return createHmac("sha256", secret ?? "local-development-only")
    .update(value)
    .digest("base64url");
}

export async function startSession(userId: string): Promise<void> {
  const value = `${userId}.${Math.floor(Date.now() / 1000) + MAX_AGE}`;
  (await cookies()).set(COOKIE, `${value}.${sign(value)}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: MAX_AGE,
    path: "/",
  });
}

export async function endSession(): Promise<void> {
  (await cookies()).delete(COOKIE);
}

export async function currentUser() {
  const raw = (await cookies()).get(COOKIE)?.value;
  const [userId, expires, signature] = raw?.split(".") ?? [];
  if (!userId || !expires || !signature) return null;
  const expected = Buffer.from(sign(`${userId}.${expires}`));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  if (Number(expires) < Date.now() / 1000) return null;
  const db = await getDb();
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  return user ?? null;
}

export async function requireBroker() {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (user.role !== "broker") notFound();
  return user;
}

export async function requirePolicyholder() {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (user.role !== "policyholder" || !user.customerId) notFound();
  return { ...user, customerId: user.customerId };
}

/** Policyholders can only reach their own policies. Others look like they do not exist. */
export async function requireOwnPolicy(policyId: string) {
  const user = await requirePolicyholder();
  if (!/^[0-9a-f-]{36}$/i.test(policyId)) notFound();
  const db = await getDb();
  const [policy] = await db.select().from(policies).where(eq(policies.id, policyId));
  if (!policy || policy.customerId !== user.customerId) notFound();
  return { user, policy };
}
