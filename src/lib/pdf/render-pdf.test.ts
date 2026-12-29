import { afterEach, expect, it, vi } from "vitest";
import { renderHtmlToPdf } from "./render-pdf";

/** What the library sees when it is loaded: it decides then, once, whether to unpack Chromium's system files. */
const seen = vi.hoisted(() => ({ runtime: undefined as string | undefined }));
vi.mock("@sparticuz/chromium-min", () => {
  seen.runtime = process.env.AWS_LAMBDA_JS_RUNTIME;
  return { default: { args: [], defaultViewport: null, executablePath: async () => "/tmp/chromium" } };
});
vi.mock("puppeteer-core", () => ({ launch: async () => { throw new Error("launched"); } }));

afterEach(() => vi.unstubAllEnvs());

it("on the server, the Chromium library is told a system it knows before it is loaded (Node 24 on staging, 2026-12-29)", async () => {
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("AWS_LAMBDA_JS_RUNTIME", undefined);
  await expect(renderHtmlToPdf("<p>Brief</p>")).rejects.toThrow("launched");
  expect(seen.runtime).toBe("nodejs22.x");
});
