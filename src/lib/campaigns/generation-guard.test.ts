import { describe, expect, it } from "vitest";
import { TargetingGenerationError, assertUsableTargeting } from "./generation-guard";
import { isDefinitiveGenerationResponse } from "./pending-generation";

describe("assertUsableTargeting (AI-03: never charge for degraded output)", () => {
  it("passes targeting the model wrote", () => {
    expect(() => assertUsableTargeting({ generation_status: "generated" })).not.toThrow();
  });

  it("rejects default (fallback) audience targeting", () => {
    expect(() => assertUsableTargeting({ generation_status: "fallback" })).toThrow(TargetingGenerationError);
  });
});

describe("isDefinitiveGenerationResponse", () => {
  it("treats 4xx as final", () => {
    expect(isDefinitiveGenerationResponse(422, { error: "x" })).toBe(true);
    expect(isDefinitiveGenerationResponse(402, null)).toBe(true);
  });

  it("treats a 5xx stating nothing was charged as final (no receipt polling)", () => {
    expect(isDefinitiveGenerationResponse(502, { error: "x", charged: false })).toBe(true);
  });

  it("keeps ambiguous 5xx responses in receipt-recovery mode", () => {
    expect(isDefinitiveGenerationResponse(500, { error: "x" })).toBe(false);
    expect(isDefinitiveGenerationResponse(503, null)).toBe(false);
    expect(isDefinitiveGenerationResponse(502, { charged: "false" })).toBe(false);
  });
});
