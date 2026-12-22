import { describe, expect, it } from "vitest";
import { parseGenerateRequest } from "@/modules/briefs/evidence-package/request";
import registry from "@/modules/policy/rulesets/channels.json";
import { generationChannel, META_PLATFORMS, UNSUPPORTED_PLATFORMS, type Platform } from "./channels";

const request = (platform: unknown) => parseGenerateRequest({ requestId: "2f6a1c3e-6b8f-4c1d-9a7e-0d1f2a3b4c5d", brandName: "KASA", productId: 1, ...(platform === undefined ? {} : { platform }) });

describe("the generation channel", () => {
  it("names every other channel of the governed registry as unsupported", () => {
    const channels = registry.channels.map((entry) => entry.channel);
    expect([...UNSUPPORTED_PLATFORMS].sort()).toEqual(channels.filter((channel) => channel !== "meta").sort());
  });

  it("is Meta for no platform, Meta, Facebook and Instagram, and nothing for the others", () => {
    for (const platform of [undefined, ...META_PLATFORMS]) expect(generationChannel(platform)).toBe("meta");
    for (const platform of UNSUPPORTED_PLATFORMS) expect(generationChannel(platform)).toBeNull();
  });

  it("is parsed exactly: another word, case, spacing or a null is an invalid request, never Meta", () => {
    for (const platform of [undefined, ...META_PLATFORMS, ...UNSUPPORTED_PLATFORMS] as Array<Platform | undefined>) expect(request(platform).ok, platform).toBe(true);
    for (const platform of ["Meta", " meta", "facebook ", "Instagram Feed", "x", "", null, 1, ["meta"]]) expect(request(platform).ok, String(platform)).toBe(false);
  });
});
