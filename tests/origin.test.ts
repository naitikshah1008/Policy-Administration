import { expect, it } from "vitest";
import { originFrom } from "@/server/origin";

it("sends people back to the address they came from", () => {
  const at = (headers: Record<string, string>) => originFrom(new Headers(headers));
  expect(at({ host: "one.vercel.app", "x-forwarded-proto": "https" })).toBe(
    "https://one.vercel.app",
  );
  expect(at({ host: "two.vercel.app" })).toBe("https://two.vercel.app");
  expect(at({ host: "localhost:3000" })).toBe("http://localhost:3000");
  expect(at({ host: "localhost.example.com" })).toBe("https://localhost.example.com");
});
