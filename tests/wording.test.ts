import { expect, it } from "vitest";
import { cancelNote, ifCancelled, priceBasis, priceSum, refundNote } from "@/domain/wording";

const cancel = (afterCents: number, paidCents: number, pendingCents = 0) =>
  cancelNote({ afterCents, paidCents, pendingCents });

it("never says money is owed when the account is settled", () => {
  expect(cancel(-825_000, 1_026_000)).toContain("$8,250.00 will be refunded");
  expect(cancel(0, 121_918)).toBe("Nothing is left to refund or pay.");
  expect(cancel(121_918, 0)).toContain("Nothing has been paid");
  expect(cancel(7_000, 730_000)).toContain("still owed");
});

it("mentions a pending payment instead of ignoring it", () => {
  expect(cancel(121_918, 0, 500_000)).toContain("pending payment of $5,000.00 is not counted");
  expect(ifCancelled({ afterCents: 0, pendingCents: 7_000, when: "today" })).toContain("$70.00");
  expect(ifCancelled({ afterCents: 0, pendingCents: 0, when: "today" })).toBe(
    "If cancelled today, nothing would be refunded or owed.",
  );
});

it("says a refund was sent only when it was", () => {
  const sent = { status: "succeeded", amountCents: 7_000 } as const;
  const waiting = { status: "pending", amountCents: 500_000 } as const;
  const failed = { status: "failed", amountCents: 7_000 } as const;
  expect(refundNote([sent], 0)).toBe("Refund of $70.00 sent to your original payment method.");
  expect(refundNote([waiting], 0)).toContain("on its way");
  expect(refundNote([sent, waiting], 0)).toMatch(/\$70\.00 sent.*\$5,000\.00 is on its way/);
  expect(refundNote([failed], -7_000)).toBe(
    "A refund did not go through, so that money is back on your account.",
  );
  expect(refundNote([failed, sent], 0)).not.toContain("did not go through"); // sent on a second try
  expect(refundNote([], 0)).toBeNull();
});

it("explains a price in words, and as a sum that works", () => {
  const part = { annualCents: 365_000, amountCents: 303_000, days: 303, yearDays: 365 };
  expect(priceBasis(part)).toBe("$3,650.00 a year, for 303 of 365 days");
  expect(priceSum(part)).toBe("$3,650.00 a year ÷ 365 days × 303 days = $3,030.00");
  const full = { annualCents: 730_000, amountCents: 730_000, days: 365, yearDays: 365 };
  expect(priceSum(full)).toBe("$7,300.00 for the full year");
  expect(priceSum({ ...part, amountCents: 1_000, days: 1 })).toContain("× 1 day =");
});
