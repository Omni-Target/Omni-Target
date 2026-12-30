import type { StoreProduct } from "@/lib/store-data";
import type { Asked } from "./live-run";

/**
 * What the merchant tells the writer: a product, and three answers that have a good first suggestion (Claude Design, file 01). Kept in
 * this tab, so buying credits or loading the page again does not lose them. Pure, apart from the two functions that keep and read them.
 */
export const GOALS = {
  sales: { value: "Drive Website Sales", title: "Drive website sales", text: "Bring new people to the product page and ask them to buy.", words: "drive website sales", short: "Website sales" },
  collection: { value: "Promote a New Collection", title: "Promote a new collection", text: "Show this product as the start of a new range.", words: "promote a new collection", short: "New collection" },
  return: { value: "Retarget Past Visitors", title: "Retarget past visitors", text: "Talk to people who’ve visited your shop before.", words: "bring past visitors back", short: "Past visitors" },
  awareness: { value: "Grow Brand Awareness", title: "Grow brand awareness", text: "Introduce your shop to new people, without pushing them to buy.", words: "grow brand awareness", short: "Brand awareness" },
} as const;
export type Goal = keyof typeof GOALS;

export const VOICES = {
  ours: { value: "Let AI decide", title: "Let AI decide", text: "We’ll pick one from your description", example: "The writer picks what suits your product best.", words: "a voice we choose", short: "our choice of voice" },
  minimal: { value: "Minimal & Editorial", title: "Minimal & Editorial", text: "Calm and exact, with few words", example: "Fig. Cedar. Soy wax.", words: "a calm, exact voice", short: "calm, exact voice" },
  bold: { value: "Bold & Direct", title: "Bold & Direct", text: "Short and straight to the point", example: "Your shelf needs this candle.", words: "a bold voice", short: "bold voice" },
  warm: { value: "Warm & Conversational", title: "Warm & Conversational", text: "Like a helpful friend", example: "Light it, put the kettle on, stay a while.", words: "a warm voice", short: "warm voice" },
  premium: { value: "Premium & Aspirational", title: "Premium & Aspirational", text: "Refined and unhurried", example: "An evening, composed in fig and cedar.", words: "a refined voice", short: "refined voice" },
} as const;
export type Voice = keyof typeof VOICES;

export type Media = { kind: "shopify" } | { kind: "none" } | { kind: "own"; url: string; name: string; video: boolean };
export interface Answers {
  productId: string | null;
  /** Null: the merchant has not said, so our suggestion stands. */
  goal: Goal | null;
  voice: Voice | null;
  media: Media | null;
  /** The merchant's own words about the product for this ad. Null: the description in Shopify. */
  words: string | null;
}
export const NO_ANSWERS: Answers = { productId: null, goal: null, voice: null, media: null, words: null };

export const goalFor = (value: string | null | undefined): Goal | null => (Object.keys(GOALS) as Goal[]).find((key) => GOALS[key].value.toLowerCase() === value?.toLowerCase()) ?? null;
export const voiceFor = (value: string | null | undefined): Voice | null => (Object.keys(VOICES) as Voice[]).find((key) => VOICES[key].value.toLowerCase() === value?.toLowerCase()) ?? null;

type Pictured = Pick<StoreProduct, "id" | "name" | "description" | "image_url">;
/** The picture the ad will use: what was chosen, or the shop's own, or none when the shop has none. */
export const mediaOf = (answers: Answers, product: Pictured | null): Media => {
  const media = answers.media ?? { kind: "shopify" as const };
  return media.kind === "shopify" && product && !product.image_url ? { kind: "none" } : media;
};
export const pictureOf = (answers: Answers, product: Pictured | null): string | null => { const media = mediaOf(answers, product); return media.kind === "own" ? media.url : media.kind === "shopify" ? product?.image_url || null : null; };
export const wordsOf = (answers: Answers, product: Pictured | null): string => answers.words ?? (product?.description || product?.name || "");

export type Part = "product" | "goal" | "voice" | "media";
export type Look = "active" | "chosen" | "suggested" | "open";
/** The sentence at the top of the studio, one answer at a time: how it stands, and its words. */
export function sentenceOf(answers: Answers, product: Pictured | null, active: Part | null): Record<Part, { look: Look; words: string }> {
  const media = mediaOf(answers, product), look = (part: Part, said: boolean, suggested: boolean): Look => (active === part ? "active" : said ? "chosen" : suggested ? "suggested" : "open");
  const has = product !== null;
  return {
    product: { look: look("product", has, false), words: product?.name ?? "pick a product" },
    goal: { look: look("goal", answers.goal !== null, has), words: answers.goal || has ? GOALS[answers.goal ?? "sales"].words : "reach a goal" },
    voice: { look: look("voice", answers.voice !== null, has), words: answers.voice || has ? VOICES[answers.voice ?? "ours"].words : "a voice" },
    media: { look: look("media", answers.media !== null, has), words: media.kind === "own" ? (media.video ? "my own video" : "my own picture") : !has && !answers.media ? "a picture" : media.kind === "none" ? "no picture" : "the Shopify photo" },
  };
}
/** The three answers in one short line, for a small screen. */
export const inShort = (answers: Answers, product: Pictured | null): string => {
  const media = mediaOf(answers, product);
  return [GOALS[answers.goal ?? "sales"].short, VOICES[answers.voice ?? "ours"].short, media.kind === "own" ? (media.video ? "own video" : "own picture") : media.kind === "none" ? "no picture" : "Shopify photo"].join(", ");
};

export const askedFor = (answers: Answers, product: Pictured, brandName: string): Asked => ({
  brandName, productId: String(product.id), merchantDescription: wordsOf(answers, product).slice(0, 20_000), campaignGoal: GOALS[answers.goal ?? "sales"].value,
  tonePreference: VOICES[answers.voice ?? "ours"].value, imageUrl: pictureOf(answers, product),
});

// ── Kept in this tab ─────────────────────────────────────────────────────────────────────────────────────────────────

const KEPT = "studio_answers";
const isMedia = (value: unknown): value is Media => {
  const media = value as { kind?: unknown; url?: unknown; name?: unknown; video?: unknown } | null;
  return media?.kind === "shopify" || media?.kind === "none" || (media?.kind === "own" && typeof media.url === "string" && media.url.startsWith("https://") && typeof media.name === "string" && typeof media.video === "boolean");
};
export function parseAnswers(raw: string | null, userId: string): Answers | null {
  try {
    const kept = JSON.parse(raw ?? "null") as { userId?: unknown; answers?: Partial<Record<keyof Answers, unknown>> } | null;
    if (!kept || kept.userId !== userId || !kept.answers) return null;
    const { productId, goal, voice, media, words } = kept.answers;
    return {
      productId: typeof productId === "string" && /^\d{1,16}$/.test(productId) ? productId : null, goal: typeof goal === "string" && Object.hasOwn(GOALS, goal) ? goal as Goal : null,
      voice: typeof voice === "string" && Object.hasOwn(VOICES, voice) ? voice as Voice : null, media: isMedia(media) ? media : null, words: typeof words === "string" ? words : null,
    };
  } catch {
    return null;
  }
}
/** What another page handed over ("Start a brief" on a product): it takes the place of what was kept. */
export function answersFromDraft(raw: string | null): Answers | null {
  try {
    const draft = JSON.parse(raw ?? "null") as { product_id?: unknown; campaign_goal?: string; tone_preference?: string } | null;
    const productId = draft?.product_id === undefined || draft?.product_id === null ? "" : String(draft.product_id);
    return /^\d{1,16}$/.test(productId) ? { ...NO_ANSWERS, productId, goal: goalFor(draft?.campaign_goal), voice: voiceFor(draft?.tone_preference) } : null;
  } catch {
    return null;
  }
}
export function keepAnswers(userId: string, answers: Answers): void { try { sessionStorage.setItem(KEPT, JSON.stringify({ userId, answers })); } catch { /* they stay for as long as the page is open */ } }
export function keptAnswers(userId: string): Answers | null { try { return parseAnswers(sessionStorage.getItem(KEPT), userId); } catch { return null; } }
