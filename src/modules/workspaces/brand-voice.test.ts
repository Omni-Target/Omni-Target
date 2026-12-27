import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ from: vi.fn(), eq: vi.fn(), row: vi.fn(), rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/platform/supabase", () => ({ supabaseAdmin: { from: h.from, rpc: h.rpc } }));

import { DEFAULT_BRAND_VOICE } from "@/modules/creative/brand-voice";
import { brandVoiceFor, saveBrandVoice } from "./brand-voice";

describe("a workspace's brand voice (task 9)", () => {
  beforeEach(() => {
    h.from.mockReset().mockReturnValue({ select: () => ({ eq: h.eq }) });
    h.eq.mockReset().mockReturnValue({ maybeSingle: h.row });
    h.row.mockReset().mockResolvedValue({ data: null, error: null });
    h.rpc.mockReset().mockResolvedValue({ error: null });
  });

  it("is the workspace's own row, or the defaults when it has none", async () => {
    expect(await brandVoiceFor("ws-1")).toEqual(DEFAULT_BRAND_VOICE);
    h.row.mockResolvedValue({ data: { em_dashes_allowed: true, avoided_words: ["cheap"], default_tone: "Bold & Direct" }, error: null });
    expect(await brandVoiceFor("ws-1")).toEqual({ emDashesAllowed: true, avoidedWords: ["cheap"], defaultTone: "Bold & Direct" });
    expect(h.from).toHaveBeenLastCalledWith("workspace_brand_voice");
    expect(h.eq).toHaveBeenLastCalledWith("workspace_id", "ws-1");
  });

  it("a read or a save that fails is an error, never the defaults", async () => {
    h.row.mockResolvedValue({ data: null, error: { code: "57014" } });
    await expect(brandVoiceFor("ws-1")).rejects.toThrow("57014");
    h.rpc.mockResolvedValue({ error: { code: "P0001" } });
    await expect(saveBrandVoice("ws-1", "user_1", DEFAULT_BRAND_VOICE)).rejects.toThrow("P0001");
  });

  it("is saved for the actor, by the names the database function takes", async () => {
    await saveBrandVoice("ws-1", "user_1", { emDashesAllowed: false, avoidedWords: ["cheap"], defaultTone: null });
    expect(h.rpc).toHaveBeenCalledWith("save_brand_voice", { p_workspace: "ws-1", p_actor: "user_1", p_em_dashes_allowed: false, p_avoided_words: ["cheap"], p_default_tone: null });
  });
});
