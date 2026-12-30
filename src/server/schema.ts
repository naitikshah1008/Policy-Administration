import {
  type AnyPgColumn,
  bigint,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { Calc } from "../domain/premium";

const id = () => uuid("id").primaryKey().defaultRandom();
const cents = (name: string) => bigint(name, { mode: "number" }).notNull();
const at = (name: string) => timestamp(name, { withTimezone: true });

export const customers = pgTable("customers", {
  id: id(),
  name: text("name").notNull(),
  contactName: text("contact_name").notNull(),
  email: text("email").notNull(),
  stripeCustomerId: text("stripe_customer_id"),
  createdAt: at("created_at").notNull().defaultNow(),
});

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  role: text("role", { enum: ["broker", "policyholder"] }).notNull(),
  customerId: uuid("customer_id").references(() => customers.id),
  passwordHash: text("password_hash").notNull(),
});

export const policies = pgTable("policies", {
  id: id(),
  number: text("number").notNull().unique(),
  customerId: uuid("customer_id")
    .notNull()
    .references(() => customers.id),
  limitLabel: text("limit_label").notNull(),
  startDate: date("start_date", { mode: "string" }).notNull(),
  endDate: date("end_date", { mode: "string" }).notNull(),
  cancelledEffective: date("cancelled_effective", { mode: "string" }),
  createdAt: at("created_at").notNull().defaultNow(),
});

/** What someone did to a policy. Append-only. */
export const policyActions = pgTable("policy_actions", {
  id: id(),
  seq: serial("seq").notNull(),
  policyId: uuid("policy_id")
    .notNull()
    .references(() => policies.id),
  type: text("type", {
    enum: [
      "issued",
      "coverage_added",
      "date_corrected",
      "coverage_removed",
      "cancelled",
      "credit_refunded",
    ],
  }).notNull(),
  summary: text("summary").notNull(),
  reason: text("reason"),
  effectiveDate: date("effective_date", { mode: "string" }).notNull(),
  actorName: text("actor_name").notNull(),
  recordedAt: at("recorded_at").notNull().defaultNow(),
});

export const coverages = pgTable(
  "coverages",
  {
    id: id(),
    policyId: uuid("policy_id")
      .notNull()
      .references(() => policies.id),
    code: text("code").notNull(),
    name: text("name").notNull(),
    annualCents: cents("annual_cents"),
  },
  (t) => [uniqueIndex("coverages_policy_code").on(t.policyId, t.code)],
);

/**
 * Two dates per version: when cover takes effect, and when we recorded it.
 * A correction or removal adds a version; it never edits the earlier one.
 */
export const coverageVersions = pgTable(
  "coverage_versions",
  {
    id: id(),
    coverageId: uuid("coverage_id")
      .notNull()
      .references(() => coverages.id),
    version: integer("version").notNull(),
    effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
    /** The first day without cover, if it was removed. Otherwise it ends with the policy. */
    effectiveTo: date("effective_to", { mode: "string" }),
    actionId: uuid("action_id")
      .notNull()
      .references(() => policyActions.id),
    recordedAt: at("recorded_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("coverage_versions_unique").on(t.coverageId, t.version)],
);

export const payments = pgTable("payments", {
  id: id(),
  policyId: uuid("policy_id")
    .notNull()
    .references(() => policies.id),
  amountCents: cents("amount_cents"),
  /** open: checkout not finished. pending: submitted, bank has not confirmed. */
  status: text("status", {
    enum: ["open", "pending", "succeeded", "failed", "expired"],
  }).notNull(),
  provider: text("provider", { enum: ["stripe", "simulated"] }).notNull(),
  checkoutSessionId: text("checkout_session_id").unique(),
  paymentIntentId: text("payment_intent_id").unique(),
  failureMessage: text("failure_message"),
  createdAt: at("created_at").notNull().defaultNow(),
  updatedAt: at("updated_at").notNull().defaultNow(),
});

export const refunds = pgTable("refunds", {
  id: id(),
  policyId: uuid("policy_id")
    .notNull()
    .references(() => policies.id),
  paymentId: uuid("payment_id")
    .notNull()
    .references(() => payments.id),
  actionId: uuid("action_id")
    .notNull()
    .references(() => policyActions.id),
  amountCents: cents("amount_cents"),
  status: text("status", { enum: ["pending", "succeeded", "failed"] }).notNull(),
  providerRefundId: text("provider_refund_id").unique(),
  failureMessage: text("failure_message"),
  createdAt: at("created_at").notNull().defaultNow(),
  updatedAt: at("updated_at").notNull().defaultNow(),
});

/** One balanced financial event. Append-only, enforced by database triggers. */
export const journals = pgTable(
  "journals",
  {
    id: id(),
    seq: serial("seq").notNull(),
    policyId: uuid("policy_id")
      .notNull()
      .references(() => policies.id),
    kind: text("kind", {
      enum: [
        "charge",
        "reversal",
        "corrected_charge",
        "cancellation_credit",
        "payment",
        "refund",
        "refund_settled",
        "refund_failed",
      ],
    }).notNull(),
    description: text("description").notNull(),
    effectiveDate: date("effective_date", { mode: "string" }).notNull(),
    postedAt: at("posted_at").notNull().defaultNow(),
    actionId: uuid("action_id").references(() => policyActions.id),
    coverageId: uuid("coverage_id").references(() => coverages.id),
    paymentId: uuid("payment_id").references(() => payments.id),
    refundId: uuid("refund_id").references(() => refunds.id),
    reversesId: uuid("reverses_id")
      .references((): AnyPgColumn => journals.id)
      .unique(),
    calc: jsonb("calc").$type<Calc>(),
    /** Names the real-world event, so the same event can never post twice. */
    sourceKey: text("source_key").notNull().unique(),
  },
  (t) => [index("journals_policy").on(t.policyId, t.seq)],
);

export type JournalKind = (typeof journals.$inferSelect)["kind"];

export const ACCOUNTS = [
  "policyholder_receivable",
  "written_premium",
  "cash",
  "refunds_payable",
] as const;
export type Account = (typeof ACCOUNTS)[number];

/** Debits are positive, credits negative. Every journal sums to zero. */
export const postings = pgTable(
  "postings",
  {
    id: id(),
    journalId: uuid("journal_id")
      .notNull()
      .references(() => journals.id),
    account: text("account", { enum: ACCOUNTS }).notNull(),
    amountCents: cents("amount_cents"),
  },
  (t) => [index("postings_journal").on(t.journalId)],
);

/** Every provider event received. The primary key is the provider's event id. */
export const providerEvents = pgTable("provider_events", {
  id: text("id").primaryKey(),
  provider: text("provider", { enum: ["stripe", "resend", "simulated"] }).notNull(),
  type: text("type").notNull(),
  policyId: uuid("policy_id").references(() => policies.id),
  objectId: text("object_id"),
  outcome: text("outcome").notNull(),
  deliveries: integer("deliveries").notNull().default(1),
  payload: jsonb("payload"),
  receivedAt: at("received_at").notNull().defaultNow(),
});

export const notices = pgTable("notices", {
  id: id(),
  policyId: uuid("policy_id")
    .notNull()
    .references(() => policies.id),
  actionId: uuid("action_id").references(() => policyActions.id),
  recipient: text("recipient").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  status: text("status", {
    enum: ["queued", "sent", "delivered", "bounced", "failed", "simulated"],
  }).notNull(),
  providerId: text("provider_id").unique(),
  createdAt: at("created_at").notNull().defaultNow(),
});
