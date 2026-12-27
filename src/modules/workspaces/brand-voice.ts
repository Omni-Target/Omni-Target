import "server-only";
import { DEFAULT_BRAND_VOICE, isBrandTone, type BrandVoice } from "@/modules/creative/brand-voice";
import { supabaseAdmin } from "@/platform/supabase";

/**
 * A workspace's brand voice (Phase 6, task 9; migration 0073). The caller names a workspace it has already checked is the
 * user's current one. The save checks the owner again in the database.
 */
export async function brandVoiceFor(workspaceId: string): Promise<BrandVoice> {
  const { data, error } = await supabaseAdmin.from("workspace_brand_voice")
    .select("em_dashes_allowed, avoided_words, default_tone").eq("workspace_id", workspaceId).maybeSingle();
  if (error) throw new Error(`workspace_brand_voice could not be read (${error.code ?? "unknown"})`);
  if (!data) return DEFAULT_BRAND_VOICE;
  const row = data as { em_dashes_allowed: boolean; avoided_words: string[]; default_tone: string | null };
  return { emDashesAllowed: row.em_dashes_allowed, avoidedWords: row.avoided_words, defaultTone: isBrandTone(row.default_tone) ? row.default_tone : null };
}

export async function saveBrandVoice(workspaceId: string, actor: string, voice: BrandVoice): Promise<void> {
  const { error } = await supabaseAdmin.rpc("save_brand_voice", {
    p_workspace: workspaceId, p_actor: actor,
    p_em_dashes_allowed: voice.emDashesAllowed, p_avoided_words: [...voice.avoidedWords], p_default_tone: voice.defaultTone,
  });
  if (error) throw new Error(`save_brand_voice failed (${error.code ?? "unknown"})`);
}
