// All money is whole cents. Nothing in the app does arithmetic on dollars.
export function formatCents(cents: number): string {
  const sign = cents < 0 ? "−" : "";
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100).toLocaleString("en-US");
  return `${sign}$${dollars}.${String(abs % 100).padStart(2, "0")}`;
}

/** Parses "1,234.50" without going through a float. Returns null if it is not a valid amount. */
export function parseDollars(input: string): number | null {
  const match = /^\$?(\d{1,9})(?:\.(\d{1,2}))?$/.exec(input.trim().replaceAll(",", ""));
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

/** Exact amount * numerator / denominator, rounded half up to a cent. */
export function mulDivRound(amountCents: number, numerator: number, denominator: number): number {
  if (amountCents < 0 || numerator < 0 || denominator <= 0) {
    throw new Error("mulDivRound expects non-negative inputs");
  }
  const n = BigInt(amountCents) * BigInt(numerator);
  const d = BigInt(denominator);
  return Number((n * 2n + d) / (d * 2n));
}
