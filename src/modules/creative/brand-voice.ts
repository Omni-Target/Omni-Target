import { matches, sameWords } from "./claim-text";

/**
 * How a workspace wants its ads to sound (Phase 6, task 9; decision D3): whether em-dashes are used, words its ads never
 * use, and the tone for a brief that names none. The models that write or correct a brief are told it, and code holds every
 * text to it with the brief's other rules (lib/campaigns/brief-repair.ts), so it adds no model call. It is about wording
 * only: no setting here can allow a claim, an offer or anything Meta's rules refuse.
 *
 * Pure. The settings are read and saved by modules/workspaces/brand-voice.ts, and the database checks them again (0073).
 */
export const BRAND_VOICE_VERSION = 1 as const;

/** The tones a merchant can choose, each as the models read it. The copy step's own prompt says more (copy-prompt.ts). */
export const BRAND_TONES = {
  "Bold & Direct": "short, punchy sentences, with the main point first",
  "Warm & Conversational": "like a helpful friend talking to one person, about everyday moments",
  "Minimal & Editorial": "few words, calm and exact, about form and material",
  "Premium & Aspirational": "refined and unhurried, about craft and care, without hype",
} as const;
export type BrandTone = keyof typeof BRAND_TONES;
export const isBrandTone = (value: unknown): value is BrandTone => typeof value === "string" && Object.hasOwn(BRAND_TONES, value);
/** What the campaign pages send when the merchant leaves the choice open. */
export const TONE_LEFT_OPEN = "Let AI decide";

export interface BrandVoice {
  emDashesAllowed: boolean;
  avoidedWords: readonly string[];
  defaultTone: BrandTone | null;
}
export const DEFAULT_BRAND_VOICE: BrandVoice = Object.freeze({ emDashesAllowed: false, avoidedWords: Object.freeze([]) as readonly string[], defaultTone: null });

export const MAX_AVOIDED_WORDS = 50;
export const MAX_AVOIDED_WORD_CHARACTERS = 40;

/** The settings in an untrusted value, tidied, or what is wrong with it in the merchant's words. */
export function parseBrandVoice(value: unknown): { ok: true; voice: BrandVoice } | { ok: false; error: string } {
  const { emDashesAllowed, avoidedWords, defaultTone } = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  if (typeof emDashesAllowed !== "boolean" || !Array.isArray(avoidedWords) || !avoidedWords.every((word) => typeof word === "string")) return { ok: false, error: "Invalid request" };
  if (defaultTone !== null && !isBrandTone(defaultTone)) return { ok: false, error: "Choose one of the listed tones." };
  const words = new Map<string, string>();
  for (const word of (avoidedWords as string[]).map((one) => one.normalize("NFC").replace(/\s+/g, " ").trim()).filter(Boolean)) {
    if (word.length > MAX_AVOIDED_WORD_CHARACTERS) return { ok: false, error: `Keep each word or phrase to ${MAX_AVOIDED_WORD_CHARACTERS} characters or fewer.` };
    if (!/[\p{L}\p{N}]/u.test(word) || /[\p{C}"]/u.test(word)) return { ok: false, error: "Use words or short phrases, without quotation marks." };
    if (!words.has(word.toLowerCase())) words.set(word.toLowerCase(), word);
  }
  if (words.size > MAX_AVOIDED_WORDS) return { ok: false, error: `Enter at most ${MAX_AVOIDED_WORDS} words or phrases.` };
  return { ok: true, voice: { emDashesAllowed, avoidedWords: [...words.values()], defaultTone } };
}

/** The tone a brief is written in: the one chosen for it, else the workspace's own. */
export const toneFor = (chosen: string | null | undefined, voice: BrandVoice): string =>
  (chosen && chosen !== TONE_LEFT_OPEN ? chosen : voice.defaultTone ?? TONE_LEFT_OPEN);

/** A tone with what it means, for the steps whose own prompt does not explain it. */
export const renderTone = (tone: string): string => (isBrandTone(tone) ? `${tone} (${BRAND_TONES[tone]})` : tone);

/** The settings as instructions, for every step that writes or corrects a brief. */
export function renderBrandVoice({ emDashesAllowed, avoidedWords }: BrandVoice): string {
  return [
    emDashesAllowed ? "" : "Punctuation: use no em-dash, and no other dash in its place. Use a comma, a colon or a new sentence.",
    avoidedWords.length ? `Words this brand never uses. Leave them out of every text a customer reads: ${avoidedWords.map((word) => `"${word}"`).join(", ")}.` : "",
  ].filter(Boolean).join("\n");
}

/** The words the brand avoids that a text uses. The product's title and the brand's name are written as they are. */
export function avoidedWordsIn(text: string, voice: BrandVoice, names: readonly string[]): string[] {
  if (!voice.avoidedWords.length) return [];
  const own = names.filter((name) => name.trim()).reduce((left, name) => left.replaceAll(name, (found) => " ".repeat(found.length)), text);
  return voice.avoidedWords.filter((word) => matches(own, sameWords(word)).length > 0);
}

const DASH = "(?:\\u2014|\\u2015|(?<=\\s)(?:\\u2013|--)(?=\\s))";
/**
 * The text without em-dashes, or the dashes used in their place. Punctuation is no reason for another model call, so code
 * puts a comma there. A range keeps a hyphen, and a name that holds a dash is left as the merchant writes it.
 */
export function withoutDashes(text: string, names: readonly string[]): string {
  if (!new RegExp(DASH).test(text)) return text;
  const held = names.filter((name) => new RegExp(DASH).test(name));
  const marked = held.reduce((left, name, index) => left.replaceAll(name, String.fromCharCode(0xe000 + index)), text);
  const plain = marked
    .replace(new RegExp(`(\\d)\\s*${DASH}\\s*(?=\\d)`, "g"), "$1-")
    .replace(new RegExp(`^\\s*${DASH}\\s*|\\s*${DASH}\\s*$`, "g"), "")
    .replace(new RegExp(`([.,;:!?\\u2026])\\s*${DASH}\\s*`, "g"), "$1 ")
    .replace(new RegExp(`\\s*${DASH}\\s*(?=[.,;:!?\\u2026])`, "g"), "")
    .replace(new RegExp(`\\s*${DASH}\\s*`, "g"), ", ");
  return held.reduce((left, name, index) => left.replaceAll(String.fromCharCode(0xe000 + index), () => name), plain);
}
