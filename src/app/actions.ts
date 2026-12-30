"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { parseDollars } from "@/domain/money";
import {
  ADD_ON_COVERAGES,
  type AddOnCode,
  LIMITS,
  type LimitOption,
  RuleError,
} from "@/domain/premium";
import { endSession, requireBroker, requireOwnPolicy, startSession } from "@/server/auth";
import { getDb } from "@/server/db";
import { requeueFailedNotices } from "@/server/email";
import { originFrom } from "@/server/origin";
import { flushOutbox } from "@/server/outbox";
import { hashPassword, temporaryPassword, verifyPassword } from "@/server/passwords";
import {
  addCoverage,
  cancelPolicy,
  correctCoverageDate,
  issuePolicy,
  refundCredit,
  removeCoverage,
} from "@/server/policy-service";
import { customers, users } from "@/server/schema";
import { startPayment } from "@/server/stripe";
import { updateFromStripe } from "@/server/stripe-check";

export type FormState = { error?: string; done?: string };

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

/** Rule violations are for the user. Anything else is logged and kept vague. */
function toError(error: unknown): FormState {
  if (error instanceof RuleError) return { error: error.message };
  console.error(error);
  return { error: "Something went wrong and nothing was changed. Try again." };
}

function dollars(form: FormData, name: string): number {
  const cents = parseDollars(text(form, name));
  if (cents === null)
    throw new RuleError("Enter the premium as a dollar amount, such as 1,250.00.");
  return cents;
}

export async function signIn(_: FormState, form: FormData): Promise<FormState> {
  try {
    const db = await getDb();
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, text(form, "email").toLowerCase()));
    if (!user || !verifyPassword(String(form.get("password") ?? ""), user.passwordHash)) {
      return { error: "That email and password do not match." };
    }
    await startSession(user.id);
  } catch (error) {
    console.error(error);
    return { error: "Sign-in is not working right now. Try again in a minute." };
  }
  redirect("/");
}

export async function signOut(): Promise<void> {
  await endSession();
  redirect("/login");
}

export type CustomerState = FormState & {
  created?: { id: string; name: string; email: string; password: string };
};

export async function createCustomer(_: CustomerState, form: FormData): Promise<CustomerState> {
  await requireBroker();
  const parsed = z
    .object({
      name: z.string().min(1, "Enter the business name.").max(120),
      contactName: z.string().min(1, "Enter a contact name.").max(120),
      email: z.email("Enter a valid email address."),
    })
    .safeParse({
      name: text(form, "name"),
      contactName: text(form, "contactName"),
      email: text(form, "email").toLowerCase(),
    });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  const password = temporaryPassword();
  try {
    const db = await getDb();
    const id = await db.transaction(async (tx) => {
      const [taken] = await tx.select().from(users).where(eq(users.email, parsed.data.email));
      if (taken) throw new RuleError("Someone already signs in with that email.");
      const [customer] = await tx.insert(customers).values(parsed.data).returning();
      if (!customer) throw new Error("Customer was not written");
      await tx.insert(users).values({
        email: parsed.data.email,
        name: parsed.data.contactName,
        role: "policyholder",
        customerId: customer.id,
        passwordHash: hashPassword(password),
      });
      return customer.id;
    });
    revalidatePath("/broker/policies/new");
    return { created: { id, name: parsed.data.name, email: parsed.data.email, password } };
  } catch (error) {
    return toError(error);
  }
}

export async function issue(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireBroker();
  let policyId: string;
  try {
    const customerId = text(form, "customerId");
    if (!customerId) throw new RuleError("Choose a customer.");
    const limit = text(form, "limit");
    if (!(limit in LIMITS)) throw new RuleError("Choose a limit.");
    const db = await getDb();
    policyId = await issuePolicy(db, user, {
      customerId,
      limit: limit as LimitOption,
      startDate: text(form, "startDate"),
      endDate: text(form, "endDate"),
      annualCents: dollars(form, "annual"),
      requestId: z.uuid().optional().catch(undefined).parse(form.get("requestId")),
    });
    await flushOutbox(db, policyId);
  } catch (error) {
    return toError(error);
  }
  redirect(`/broker/policies/${policyId}`);
}

async function change(
  policyId: string,
  done: string,
  run: (db: Awaited<ReturnType<typeof getDb>>, actor: { name: string }) => Promise<void>,
): Promise<FormState> {
  const user = await requireBroker();
  try {
    const db = await getDb();
    await run(db, user);
    await flushOutbox(db, policyId);
    revalidatePath(`/broker/policies/${policyId}`);
    return { done };
  } catch (error) {
    return toError(error);
  }
}

export async function addCoverageAction(_: FormState, form: FormData): Promise<FormState> {
  const policyId = text(form, "policyId");
  return change(policyId, "Coverage added.", async (db, actor) => {
    const code = text(form, "code");
    if (!(code in ADD_ON_COVERAGES)) throw new RuleError("Choose a coverage.");
    await addCoverage(db, actor, {
      policyId,
      code: code as AddOnCode,
      annualCents: dollars(form, "annual"),
      effectiveFrom: text(form, "effectiveFrom"),
    });
  });
}

export async function correctDateAction(_: FormState, form: FormData): Promise<FormState> {
  const policyId = text(form, "policyId");
  return change(policyId, "Start date corrected.", (db, actor) =>
    correctCoverageDate(db, actor, {
      policyId,
      coverageId: text(form, "coverageId"),
      effectiveFrom: text(form, "effectiveFrom"),
      reason: text(form, "reason"),
    }),
  );
}

export async function removeCoverageAction(_: FormState, form: FormData): Promise<FormState> {
  const policyId = text(form, "policyId");
  return change(policyId, "Coverage removed.", (db, actor) =>
    removeCoverage(db, actor, {
      policyId,
      coverageId: text(form, "coverageId"),
      effectiveDate: text(form, "effectiveDate"),
      reason: text(form, "reason"),
    }),
  );
}

export async function cancelAction(_: FormState, form: FormData): Promise<FormState> {
  const policyId = text(form, "policyId");
  return change(policyId, "Policy cancelled.", (db, actor) =>
    cancelPolicy(db, actor, {
      policyId,
      effectiveDate: text(form, "effectiveDate"),
      reason: text(form, "reason"),
    }),
  );
}

export async function refundCreditAction(_: FormState, form: FormData): Promise<FormState> {
  const policyId = text(form, "policyId");
  return change(policyId, "Refund started.", (db, actor) => refundCredit(db, actor, policyId));
}

/** Resends anything recorded but not yet accepted by Stripe or Resend. */
export async function retryOutbox(_: FormState, form: FormData): Promise<FormState> {
  const policyId = text(form, "policyId");
  return change(policyId, "Tried again.", (db) => requeueFailedNotices(db, policyId));
}

/** Records a result Stripe already has, for when its message never reached us. */
export async function updateFromStripeAction(_: FormState, form: FormData): Promise<FormState> {
  await requireBroker();
  const stripeId = text(form, "stripeId");
  if (!/^(pi|re|pyr)_\w+$/.test(stripeId)) return { error: "That is not a Stripe record." };
  try {
    const db = await getDb();
    const policyId = await updateFromStripe(db, stripeId);
    if (policyId) await flushOutbox(db, policyId);
    revalidatePath("/broker/stripe-check");
    return { done: "Updated." };
  } catch (error) {
    return toError(error);
  }
}

export async function pay(_: FormState, form: FormData): Promise<FormState> {
  const policyId = text(form, "policyId");
  await requireOwnPolicy(policyId);
  let url: string;
  try {
    url = await startPayment(await getDb(), policyId, originFrom(await headers()));
  } catch (error) {
    return toError(error);
  }
  redirect(url);
}
