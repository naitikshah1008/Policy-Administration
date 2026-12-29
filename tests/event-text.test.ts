import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { eventResult, eventTitle, objectLabel } from "@/domain/event-text";

it("has plain wording for every event the app handles", () => {
  const code = ["src/server/stripe.ts", "src/server/email.ts"]
    .map((file) => readFileSync(file, "utf8"))
    .join("\n");
  const handled = [...code.matchAll(/"((?:checkout|payment_intent|refund|email)\.[a-z_.]+)"/g)];
  expect(handled.length).toBeGreaterThan(10);
  for (const [, type = ""] of handled) expect(eventTitle(type, null), type).not.toBe(type);
});

it("calls a refund completed only when Stripe says so", () => {
  expect(eventTitle("refund.updated", "succeeded")).toBe("Refund completed");
  expect(eventTitle("refund.updated", "pending")).toBe("Refund updated");
});

it("says plainly what each message changed", () => {
  expect(eventResult("Payment posted: $70.00")).toBe("$70.00 added to the ledger");
  expect(eventResult("No change: payment already posted")).toBe(
    "Already recorded, nothing changed",
  );
  expect(eventResult("Ignored: unknown payment")).toContain("ignored");
  expect(eventResult("Something new")).toBe("Something new");
});

it("names what each id refers to", () => {
  expect(["pi_1", "re_1", "pyr_1", "cs_test_1"].map(objectLabel)).toEqual([
    "Payment ID",
    "Refund ID",
    "Refund ID",
    "Checkout ID",
  ]);
});
