// @vitest-environment node
import { expect, it, vi } from "vitest";

// The client factory (Phase 6, task 3; F8, F9): one client, the SDK's own retries off, a default timeout.
const constructed = vi.hoisted(() => [] as unknown[]);
vi.mock("@anthropic-ai/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@anthropic-ai/sdk")>();
  class Recorded {
    messages = { create: vi.fn() };
    constructor(options: unknown) { constructed.push(options); }
  }
  return { ...actual, default: Recorded };
});

import { getModelClient, modelAccessConfigured } from "./client";

it("builds one client with the SDK's retries off and a timeout", () => {
  const first = getModelClient();
  const second = getModelClient();
  expect(second).toBe(first);
  expect(constructed).toEqual([{ maxRetries: 0, timeout: 60_000 }]);
});

it("reports model access as configured only with a non-empty key", () => {
  expect(modelAccessConfigured({ ANTHROPIC_API_KEY: "sk-test" })).toBe(true);
  expect(modelAccessConfigured({ ANTHROPIC_API_KEY: "  " })).toBe(false);
  expect(modelAccessConfigured({})).toBe(false);
});
