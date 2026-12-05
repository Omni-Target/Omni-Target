import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Phase 6 evaluation, run stage only: started by evals/brief/bin/eval.sh inside the contained run container.
// Never part of CI or the unit suite. Console output is silenced so prompts and model text stay out of logs.
export default defineConfig({
  cacheDir: "/tmp/vitest-run-cache",
  test: {
    environment: "node",
    include: ["evals/brief/stages/run.eval.ts"],
    testTimeout: 4 * 60 * 60 * 1000,
    fileParallelism: false,
    silent: true,
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("../../src", import.meta.url)),
      "server-only": fileURLToPath(new URL("../../test/stubs/server-only.ts", import.meta.url)),
    },
  },
});
