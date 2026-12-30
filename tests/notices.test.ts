import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { type Db, openLocalDb } from "@/server/db";
import { requeueFailedNotices, sendQueuedNotices } from "@/server/email";
import { issuePolicy } from "@/server/policy-service";
import { customers, notices } from "@/server/schema";

let db: Db;
let policyId: string;

beforeAll(async () => {
  db = await openLocalDb();
});
beforeEach(async () => {
  vi.stubEnv("RESEND_API_KEY", "re_not_real");
  vi.spyOn(console, "error").mockImplementation(() => {});
  const [customer] = await db
    .insert(customers)
    .values({ name: "Test Co", contactName: "Pat", email: "pat@example.com" })
    .returning();
  policyId = await issuePolicy(
    db,
    { name: "Broker" },
    {
      customerId: customer?.id ?? "",
      limit: "1m-2m",
      startDate: "2027-01-01",
      endDate: "2028-01-01",
      annualCents: 730_000,
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const status = async () =>
  (await db.select().from(notices).where(eq(notices.policyId, policyId)))[0]?.status;
const reply = (body: object, code = 200) =>
  new Response(JSON.stringify(body), {
    status: code,
    headers: { "content-type": "application/json" },
  });

it("leaves a notice alone when another request is already sending it", async () => {
  const conflict = { name: "concurrent_idempotent_requests", message: "Busy", statusCode: 409 };
  vi.stubGlobal("fetch", async () => reply(conflict, 409));
  await sendQueuedNotices(db, policyId);
  expect(await status()).toBe("queued");
});

it("does not let a slower duplicate undo a delivery", async () => {
  vi.stubGlobal("fetch", async () => {
    await db.update(notices).set({ status: "delivered" }).where(eq(notices.policyId, policyId));
    return reply({ id: "email_slow" });
  });
  await sendQueuedNotices(db, policyId);
  expect(await status()).toBe("delivered");
});

it("records a failure, and can send again", async () => {
  vi.stubGlobal("fetch", async () => reply({ name: "invalid_api_key", message: "No" }, 401));
  await sendQueuedNotices(db, policyId);
  expect(await status()).toBe("failed");
  vi.stubGlobal("fetch", async () => reply({ id: "email_retry" }));
  await requeueFailedNotices(db, policyId);
  await sendQueuedNotices(db, policyId);
  expect(await status()).toBe("sent");
});

it("sends an email the customer can recognise, and keeps the app's copy short", async () => {
  vi.stubEnv("APP_URL", "https://desk.example/");
  let sent = { to: "", subject: "", text: "" };
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    sent = JSON.parse(String(init.body));
    return reply({ id: "email_wording" });
  });
  await sendQueuedNotices(db, policyId);
  const [notice] = await db.select().from(notices).where(eq(notices.policyId, policyId));
  expect(sent.to).toBe("delivered@resend.dev");
  expect(sent.subject).toBe("Your Test Co policy: issued");
  expect(sent.text).toMatch(/^Hi Pat,\n\nYour policy is in place\./);
  expect(sent.text).toContain(`https://desk.example/account/policies/${policyId}`);
  expect(sent.text).toMatch(/Policy Desk\nPolicy number: GL-\d{7}$/);
  expect(notice?.body).not.toContain("Hi Pat");
});
