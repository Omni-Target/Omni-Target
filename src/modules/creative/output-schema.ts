import { z } from "zod";
import { responseContract, type ResponseContract } from "@/platform/ai/structured-output";
import { KEEP_REASONS, type KeepReason } from "./claims";
import type { CtaLabel } from "./cta";

/**
 * The strict answers the brief's model steps must give (Phase 6, task 5; AI-01): every property required, none extra, and
 * only `copywriterNote` nullable. The product title, peak days, launch timing and budget reasoning are not asked for:
 * code writes them.
 */

/** One of the listed values. The model's capitalisation is corrected; any other value is refused. */
const oneOf = <const T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess(
    (value) => (typeof value === "string" ? values.find((v) => v.toLowerCase() === value.trim().toLowerCase()) ?? value : value),
    z.enum(values),
  );

export const HOOK_ANGLES = [
  "Problem / Friction",
  "Identity / Status",
  "Material / Craftsmanship",
  "Usability / Transformation",
  "Contrarian / Curiosity",
  "Offer / Risk Reversal",
] as const;

export interface CopyOutput {
  headline: string;
  primaryText: string;
  description: string;
  cta: CtaLabel;
  /** Null when the model has nothing to add. Never filled in by code. */
  copywriterNote: string | null;
  angleUsed: string;
}

export interface HookOutput {
  angle: (typeof HOOK_ANGLES)[number];
  visual_cue: string;
  on_screen_text: string;
  primary_text_hook: string;
}

export interface TargetingOutput {
  demographics: {
    gender: "All" | "Men" | "Women";
    demographic_justification: string;
    age_min: number;
    age_max: number;
    age_reasoning: string;
  };
  creative_hooks: HookOutput[];
}

const hooks = z.array(z.strictObject({
  angle: oneOf(HOOK_ANGLES),
  visual_cue: z.string(),
  on_screen_text: z.string(),
  primary_text_hook: z.string(),
}));

/** The copy. The model can only answer with a button this product is eligible for. */
export function copyContract(eligible: readonly CtaLabel[]): ResponseContract<CopyOutput> {
  if (!eligible.length) throw new Error("no eligible call to action");
  return responseContract<CopyOutput>(z.strictObject({
    headline: z.string(),
    primaryText: z.string(),
    description: z.string(),
    cta: oneOf(eligible as readonly [CtaLabel, ...CtaLabel[]]),
    copywriterNote: z.preprocess((value) => (typeof value === "string" ? value.trim() || null : value), z.string().nullable()),
    angleUsed: z.string(),
  }));
}

export const TARGETING_CONTRACT: ResponseContract<TargetingOutput> = responseContract<TargetingOutput>(z.strictObject({
  demographics: z.strictObject({
    gender: oneOf(["All", "Men", "Women"]),
    demographic_justification: z.string(),
    age_min: z.number(),
    age_max: z.number(),
    age_reasoning: z.string(),
  }),
  creative_hooks: hooks,
}));

export const HOOKS_CONTRACT: ResponseContract<{ creative_hooks: HookOutput[] }> = responseContract<{ creative_hooks: HookOutput[] }>(
  z.strictObject({ creative_hooks: hooks }),
);

export interface Correction {
  /** The field's ID, as it was asked. */
  id: string;
  /** "no", or why the line should stay as it is. Code decides whether the reason holds (claims.ts, `mayKeep`). */
  keep: "no" | KeepReason;
  /** The words the reason rests on. Empty for "no". */
  quote: string;
  /** The field's whole new text, always: it is used unless the line is kept. */
  text: string;
}
/** The one correction of a brief: for each field it was asked about, its new text or a reason to keep it, and nothing else. */
export const CORRECTIONS_CONTRACT: ResponseContract<{ corrections: Correction[] }> = responseContract<{ corrections: Correction[] }>(
  z.strictObject({ corrections: z.array(z.strictObject({ id: z.string(), keep: oneOf(["no", ...KEEP_REASONS]), quote: z.string(), text: z.string() })) }),
);

/** One line put another way: a few versions of it, the best first. Code takes the first that keeps every rule. */
export const LINE_CONTRACT: ResponseContract<{ versions: string[] }> = responseContract<{ versions: string[] }>(z.strictObject({ versions: z.array(z.string()) }));
