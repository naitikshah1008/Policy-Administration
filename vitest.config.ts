import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["tests/**/*.test.ts"],
    // Most files start their own database, which is slow on a small shared machine.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
