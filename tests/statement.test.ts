import { expect, it } from "vitest";
import { groupCorrections } from "@/domain/statement";

const entry = (
  kind: string,
  actionId: string | null,
  amountCents: number,
  balanceCents: number,
) => ({
  kind,
  actionId,
  amountCents,
  balanceCents,
});

it("shows a correction as one row with its net effect", () => {
  const rows = groupCorrections([
    entry("charge", "a", 296_000, 296_000),
    entry("payment", null, -296_000, 0),
    entry("reversal", "b", -296_000, -296_000),
    entry("corrected_charge", "b", 303_000, 7_000),
  ]);
  expect(rows.map((r) => r.type)).toEqual(["entry", "entry", "correction"]);
  const last = rows[2];
  if (last?.type !== "correction") throw new Error("Expected a correction");
  expect(last.netCents).toBe(7_000);
  expect(last.charge.balanceCents).toBe(7_000);
});

it("keeps every entry and the total, including repeated corrections", () => {
  const entries = [
    entry("charge", "a", 100, 100),
    entry("reversal", "b", -100, 0),
    entry("corrected_charge", "b", 120, 120),
    entry("reversal", "c", -120, 0),
    entry("corrected_charge", "c", 90, 90),
  ];
  const rows = groupCorrections(entries);
  expect(rows.map((r) => r.type)).toEqual(["entry", "correction", "correction"]);
  const flat = rows.flatMap((r) => (r.type === "entry" ? [r.entry] : [r.reversal, r.charge]));
  expect(flat).toEqual(entries);
  const total = rows.reduce(
    (sum, r) => sum + (r.type === "entry" ? r.entry.amountCents : r.netCents),
    0,
  );
  expect(total).toBe(90);
});

it("never merges entries from different actions", () => {
  const rows = groupCorrections([
    entry("reversal", "b", -100, -100),
    entry("corrected_charge", "c", 120, 20),
  ]);
  expect(rows.map((r) => r.type)).toEqual(["entry", "entry"]);
});
