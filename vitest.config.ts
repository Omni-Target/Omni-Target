import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // jsdom so the `typeof window !== "undefined"` branch in buildBriefPdfPayload
    // (the budget-reasoning rewrite) is actually exercised, matching the browser.
    environment: "jsdom",
    // Phase 6 Task 2: the evaluation harness's own tests (spend guard, scoring checks, network rules) run in Verify too.
    // Phase 6.5 task 6.5-6: the policy operator commands' own rules (offline) run in Verify too.
    // Phase 8: the migration runner's connection rules (offline). Top level only: supabase/tests/ is the Database job's.
    include: ["src/**/*.{test,spec}.{ts,tsx}", "evals/**/*.test.{mjs,ts}", "scripts/ops/policy/**/*.test.ts", "supabase/*.test.mjs"],
    // Real Postgres tests run in the Database job (vitest.db.config.mjs); live
    // staging and Shopify checks only by hand (vitest.live.config.mjs).
    exclude: ["**/node_modules/**", "src/**/*.db.test.{ts,tsx}", "src/**/*.live.test.ts", "scripts/**/*.db.test.ts"],
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./test/stubs/server-only.ts", import.meta.url)),
    },
  },
});
