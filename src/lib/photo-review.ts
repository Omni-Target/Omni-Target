import type { CreativeHook } from "@/lib/brief-pdf-types";
import { clean } from "@/modules/creative/claim-text";
import { sentences } from "@/modules/creative/counting";
import type { Finding } from "@/modules/creative/final-read";

/**
 * What the merchant decides when the final read thinks that the photo contradicts the ad, but is not certain (owner decision
 * D24, 2026-12-29). A certain finding is left out before the brief is saved. An uncertain one stays in the ad, so nobody copies
 * or exports that ad until the merchant has kept, edited or removed the text. Only `contradicts_photo` with `certain: "no"`
 * asks this: every other doubt is recorded and nothing more, as before.
 *
 * The finding stays in the brief's record as the reader gave it (`corrections.read.doubts`). The decisions stand beside it, in
 * `photo_review`. What is open is worked out from the two and the saved text, never stored. Pure; shared by the server, which
 * enforces it, and the pages.
 */
export const PHOTO_REVIEW_VERSION = 1 as const;
export const PHOTO_REVIEW_FIRST = "Your photo may show something different from this ad. Keep, edit or remove the text in question first.";
export const MAX_EDITED_TEXT = 1000;

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields => (value && typeof value === "object" && !Array.isArray(value) ? value as Fields : {});
const array = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const string = (value: unknown): string => (typeof value === "string" ? value : "");

// ── The ad as it is saved ────────────────────────────────────────────────────────────────────────────────────────────

export interface SavedAd {
  headline: string;
  primaryText: string;
  description: string;
  copywriterNote: string | null;
  hooks: readonly CreativeHook[];
}
/** A campaign's row, or one of its versions. */
export interface SavedRow { headline?: string | null; primary_text?: string | null; description?: string | null; copywriter_note?: string | null; brief_data?: unknown }

/** The brief a page shows: a version's own text, or the campaign's for a brief older than versions, and the hooks written last. */
export function savedBrief(campaign: SavedRow, version: SavedRow | null): { ad: SavedAd; data: Fields } {
  const data = fields(version?.brief_data ?? campaign.brief_data);
  const row = version ?? campaign;
  const copy = !version && data.generatedCopy ? fields(data.generatedCopy)
    : { headline: row.headline, primaryText: row.primary_text, description: row.description, copywriterNote: row.copywriter_note };
  const hooks = data.recovered_creative_hooks ?? data.creative_hooks ?? fields(data.aiInsights).creative_hooks;
  return {
    ad: {
      headline: string(copy.headline), primaryText: string(copy.primaryText), description: string(copy.description),
      copywriterNote: string(copy.copywriterNote) || null, hooks: array(hooks) as CreativeHook[],
    },
    data,
  };
}

const COPY_FIELDS = ["headline", "primaryText", "description", "copywriterNote"] as const;
type HookText = "on_screen_text" | "primary_text_hook" | "visual_cue";
const HOOK = /^hook_([1-9])\.(on_screen_text|primary_text_hook|visual_cue)$/;
const hookOf = (field: string) => { const match = HOOK.exec(field); return match && { index: Number(match[1]) - 1, name: match[2] as HookText }; };
/** An ad can do without these. */
const OPTIONAL: readonly string[] = ["description", "copywriterNote"];

/** The text of one field, by the ID the reader uses. */
export function textAt(ad: SavedAd, field: string): string {
  const hook = hookOf(field);
  if (hook) return string(ad.hooks[hook.index]?.[hook.name]);
  const name = COPY_FIELDS.find((one) => one === field);
  return name ? ad[name] ?? "" : "";
}

export function withText(ad: SavedAd, field: string, text: string): SavedAd {
  const hook = hookOf(field);
  if (hook) return { ...ad, hooks: ad.hooks.map((one, index) => (index === hook.index ? { ...one, [hook.name]: text } : one)) };
  return { ...ad, [field]: field === "copywriterNote" ? text || null : text };
}

const NAMES: Readonly<Record<string, string>> = {
  headline: "the headline", primaryText: "the primary text", description: "the description", copywriterNote: "the note on this approach",
  on_screen_text: "the on-screen text", primary_text_hook: "the opening line", visual_cue: "the visual direction",
};
export function fieldName(field: string): string {
  const hook = hookOf(field);
  return hook ? `${NAMES[hook.name]} of hook ${hook.index + 1}` : NAMES[field] ?? "the ad";
}

// ── Where a finding stands ───────────────────────────────────────────────────────────────────────────────────────────

/** One or more whole sentences of one field, exactly as saved. */
export interface Place { field: string; text: string }

/** Words alone, as the final read compares them. */
const plain = (text: string) => clean(text).toLowerCase().replace(/[^\p{L}\p{N}%]+/gu, " ").trim();
const holds = (text: string, words: string) => ` ${plain(text)} `.includes(` ${words} `);

/** Where each sentence of the text stands in it. */
function spansOf(text: string): Array<{ start: number; end: number }> {
  let end = 0;
  return sentences(text).map((sentence) => {
    const start = text.indexOf(sentence, end);
    end = start + sentence.length;
    return { start, end };
  });
}

/** Every run of sentences these words stand in. Words can run over the end of one. */
function runsWith(text: string, words: string): string[] {
  const spans = spansOf(text);
  const parts = spans.map(({ start, end }) => plain(text.slice(start, end)));
  const all = ` ${parts.join(" ")} `;
  const runs = new Map<string, string>();
  for (let at = words ? all.indexOf(` ${words} `) : -1; at >= 0; at = all.indexOf(` ${words} `, at + 1)) {
    let next = 0;
    const inside = parts.flatMap((part, index) => {
      const start = next;
      next += part.length + 1;
      return start < at + words.length && at < start + part.length ? [index] : [];
    });
    const [first, last] = [inside[0], inside[inside.length - 1]];
    runs.set(`${first}-${last}`, text.slice(spans[first].start, spans[last].end));
  }
  return [...runs.values()];
}

/** How many hooks the reader can have seen. */
const ALL_HOOKS = 3;
/**
 * The fields a finding can be about. A hook that was left out after the read moves the later ones up, so with fewer than three
 * hooks a finding can stand at its own number or at an earlier one.
 */
function fieldsFor(line: string, ad: SavedAd): string[] {
  const hook = hookOf(line);
  if (!hook || ad.hooks.length >= ALL_HOOKS) return [line];
  return ad.hooks.flatMap((_, index) => (index <= hook.index ? [`hook_${index + 1}.${hook.name}`] : []));
}
const textIn = (ad: SavedAd, field: string) => textAt(ad, field).normalize("NFC");
const placesOf = (finding: Finding, ad: SavedAd): Place[] =>
  fieldsFor(finding.line, ad).flatMap((field) => runsWith(textIn(ad, field), plain(finding.quote)).map((text) => ({ field, text })));

/** The sentences the merchant can point at when the words are not in one place: those that have them, or else all of these fields. */
function choicesFor(finding: Finding, ad: SavedAd): Place[] {
  const places = placesOf(finding, ad);
  const hook = hookOf(finding.line);
  const possible = hook ? ad.hooks.map((_, index) => `hook_${index + 1}.${hook.name}`) : [finding.line];
  const all = places.length ? places : possible.flatMap((field) => sentences(textIn(ad, field)).map((text) => ({ field, text })));
  return all.filter((place, index) => all.findIndex((one) => one.field === place.field && one.text === place.text) === index);
}

// ── What is open, and what was decided ───────────────────────────────────────────────────────────────────────────────

export type PhotoDecisionKind = "keep" | "edit" | "remove";
/** One decision about one finding, as the brief keeps it. Written by the server alone. */
export interface PhotoDecision {
  /** The reader's finding, as it was. */
  finding: Finding;
  decision: PhotoDecisionKind;
  field: string;
  /** The text decided on, as it was. Null when the merchant kept an ad in which the words are not in one place. */
  original: string | null;
  /** The merchant's new wording, for an edit alone. */
  text: string | null;
  /** Who found the text: the reader's words, or the merchant, who pointed at it. */
  placed_by: "reader" | "merchant";
  by: string;
  at: string;
}

export interface PhotoQuestion {
  /** What the reader said about this text. */
  findings: Finding[];
  /** Null when its words are not in the saved ad, or in more than one place: then only the merchant can say what is meant. */
  place: Place | null;
  /** Without a place: what the merchant can edit or remove. */
  choices: Place[];
}
export interface PhotoReview { open: PhotoQuestion[]; decisions: PhotoDecision[] }

export type FindingKey = Pick<Finding, "line" | "quote" | "why">;
const same = (a: FindingKey, b: FindingKey) => a.line === b.line && a.quote === b.quote && a.why === b.why;

/** The findings that ask the merchant, from the first read and from that of hooks written later. */
function uncertain(data: Fields): Finding[] {
  const doubts = [data.corrections, data.recovered_hooks_evidence].flatMap((record) => array(fields(fields(record).read).doubts)).map(fields);
  const found = doubts.filter(({ kind, certain }) => kind === "contradicts_photo" && certain === "no")
    .map(({ line, quote, why }): Finding => ({ line: string(line), quote: string(quote), kind: "contradicts_photo", certain: "no", why: string(why) }));
  return found.filter((finding, index) => found.findIndex((one) => same(one, finding)) === index);
}

const decisionsIn = (data: Fields) => array(fields(data.photo_review).decisions) as PhotoDecision[];

/**
 * Kept is answered. Edited or removed is answered once the words are nowhere else that the finding can mean: with the same
 * words in two sentences, changing one leaves a question about the other. Words in the merchant's own new wording are theirs.
 */
function isAnswered(finding: Finding, decisions: readonly PhotoDecision[], ad: SavedAd): boolean {
  const own = decisions.filter((one) => same(one.finding, finding));
  if (!own.length) return false;
  return own.some(({ decision }) => decision === "keep")
    || placesOf(finding, ad).every((place) => own.some(({ field, text }) => field === place.field && text !== null && holds(text, plain(place.text))));
}

export function photoReview({ ad, data }: { ad: SavedAd; data: unknown }): PhotoReview {
  const decisions = decisionsIn(fields(data));
  const open: PhotoQuestion[] = [];
  for (const finding of uncertain(fields(data))) {
    if (isAnswered(finding, decisions, ad)) continue;
    const places = placesOf(finding, ad);
    const place = places.length === 1 ? places[0] : null;
    const about = place && open.find((one) => one.place?.field === place.field && one.place.text === place.text);
    if (about) about.findings.push(finding);
    else open.push({ findings: [finding], place, choices: place ? [] : choicesFor(finding, ad) });
  }
  return { open, decisions };
}

/** Whether a brief has findings that ask the merchant, answered or not. */
export const hasPhotoFindings = (data: unknown): boolean => uncertain(fields(data)).length > 0;

// ── A decision ───────────────────────────────────────────────────────────────────────────────────────────────────────

export interface PhotoDecisionRequest {
  /** Names the question: any of its findings. */
  finding: FindingKey;
  decision: PhotoDecisionKind;
  /** The text as the merchant saw it. Null only to keep an ad in which the words are not in one place. */
  place: Place | null;
  /** The new wording, for an edit alone. */
  text: string | null;
}
export type PhotoRefusal = "not_open" | "text_changed" | "text_missing" | "text_unchanged" | "text_too_long" | "words_still_there" | "needs_text";
/** What the merchant is told. */
export const PHOTO_REFUSALS: Readonly<Record<PhotoRefusal, string>> = {
  not_open: "This point already has an answer. Reload the page to see it.",
  text_changed: "The saved text is no longer the one you saw. Reload the page, then decide.",
  text_missing: "Write the new text first.",
  text_unchanged: "The text is still the same. Change it, or choose Keep.",
  text_too_long: "The new text is too long.",
  words_still_there: "The words in question are still there. Change them, or choose Keep.",
  needs_text: "The ad needs this text, so it cannot be left empty. Edit it instead.",
};

/** The text without these sentences, or with others in their place. Everything else stays, line breaks too. */
function replaced(text: string, original: string, next: string): string {
  const spans = spansOf(text);
  const length = sentences(original).length;
  let result = text;
  // From the end, so that the earlier positions still hold. The same sentence said twice goes twice.
  for (let first = spans.length - length; length > 0 && first >= 0; first -= 1) {
    const { start } = spans[first];
    const { end } = spans[first + length - 1];
    if (text.slice(start, end) !== original) continue;
    const [before, after] = [result.slice(0, start), result.slice(end)];
    if (next) { result = `${before}${next}${after}`; continue; }
    const gaps = [/\s*$/.exec(before)![0], /^\s*/.exec(after)![0]];
    result = [before.trimEnd(), after.trimStart()].filter(Boolean).join(gaps.find((gap) => gap.includes("\n")) ?? " ");
  }
  return result;
}

/** Whether the ad still has everything it needs without this text. */
export const canRemove = (ad: SavedAd, place: Place): boolean =>
  OPTIONAL.includes(place.field) || sentences(replaced(textIn(ad, place.field), place.text, "")).length > 0;

/** An edited sentence is one run of text, whatever was typed around it. */
const typed = (text: string | null) => (text ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
/** From this many words on, the reader's words in the new text are the same statement. One shared word shows nothing. */
const SAME_STATEMENT = 3;

export interface AppliedDecision {
  ad: SavedAd;
  /** What this decision adds to the record: one entry for each finding about the text. */
  added: PhotoDecision[];
  /** The field that changed; null when the merchant kept the text. */
  change: { field: string; before: string; after: string } | null;
}

/** What a decision does to the ad and to the record. The rules for new wording are the caller's: they need the product's evidence. */
export function decide(brief: { ad: SavedAd; data: unknown }, request: PhotoDecisionRequest, who: { by: string; at: string }): { ok: true; result: AppliedDecision } | { ok: false; reason: PhotoRefusal } {
  const refuse = (reason: PhotoRefusal) => ({ ok: false as const, reason });
  const question = photoReview(brief).open.find(({ findings }) => findings.some((finding) => same(finding, request.finding)));
  if (!question) return refuse("not_open");
  const { place, decision } = request;
  const known = question.place ? [question.place] : question.choices;
  const isKnown = place ? known.some((one) => one.field === place.field && one.text === place.text) : !question.place && decision === "keep";
  if (!isKnown) return refuse("text_changed");

  const text = decision === "edit" ? typed(request.text) : null;
  const added = question.findings.map((finding): PhotoDecision => ({
    finding, decision, field: place?.field ?? finding.line, original: place?.text ?? null, text, placed_by: question.place ? "reader" : "merchant", ...who,
  }));
  if (decision === "keep" || !place) return { ok: true, result: { ad: brief.ad, added, change: null } };

  if (text === null && !canRemove(brief.ad, place)) return refuse("needs_text");
  if (text !== null) {
    if (!plain(text)) return refuse("text_missing");
    if (text.length > MAX_EDITED_TEXT) return refuse("text_too_long");
    if (plain(text) === plain(place.text)) return refuse("text_unchanged");
    const statements = question.findings.map(({ quote }) => plain(quote)).filter((quote) => quote.split(" ").length >= SAME_STATEMENT);
    if (statements.some((quote) => holds(text, quote))) return refuse("words_still_there");
  }
  const after = replaced(textIn(brief.ad, place.field), place.text, text ?? "");
  return { ok: true, result: { ad: withText(brief.ad, place.field, after), added, change: { field: place.field, before: textAt(brief.ad, place.field), after } } };
}

export const copyOf = ({ headline, primaryText, description, copywriterNote }: SavedAd): Omit<SavedAd, "hooks"> => ({ headline, primaryText, description, copywriterNote });

/** The brief's record with the decision: the text wherever the record holds it, and the decisions after the earlier ones. */
export function recordDecision(data: unknown, { ad, added, change }: AppliedDecision, offerValidUntil: string | null = null): Fields {
  const saved = fields(data);
  const review = fields(saved.photo_review);
  const insights = fields(saved.aiInsights);
  const hook = change && hookOf(change.field);
  const inHooks = (hooks: unknown) => array(hooks).map((one, index) => (
    hook && index === hook.index && fields(one)[hook.name] === change.before ? { ...fields(one), [hook.name]: change.after } : one));
  return {
    ...saved,
    ...(saved.generatedCopy ? { generatedCopy: { ...fields(saved.generatedCopy), ...copyOf(ad) } } : {}),
    ...(hook && saved.recovered_creative_hooks ? { recovered_creative_hooks: inHooks(saved.recovered_creative_hooks) } : {}),
    ...(hook && saved.creative_hooks ? { creative_hooks: inHooks(saved.creative_hooks) } : {}),
    ...(hook && insights.creative_hooks ? { aiInsights: { ...insights, creative_hooks: inHooks(insights.creative_hooks) } } : {}),
    photo_review: {
      ...review, version: PHOTO_REVIEW_VERSION, decisions: [...decisionsIn(saved), ...added],
      // The offers an edit states end too (lib/offer-validity.ts).
      ...(offerValidUntil ? { offerValidUntil: [offerValidUntil, string(review.offerValidUntil)].filter(Boolean).sort()[0] } : {}),
    },
  };
}

/** Whether this very decision about this very text is in the record already, as after a second click. */
export const isRecorded = (data: unknown, { finding, decision, place, text }: PhotoDecisionRequest): boolean =>
  decisionsIn(fields(data)).some((one) => same(one.finding, finding) && one.decision === decision && one.original === (place?.text ?? null)
    && (!place || one.field === place.field) && (decision !== "edit" || one.text === typed(text)));

/** What the server answers with, for a page that holds the brief itself. */
export interface SavedPhotoDecision { copy: Omit<SavedAd, "hooks">; creative_hooks: readonly CreativeHook[]; photo_review: unknown }
