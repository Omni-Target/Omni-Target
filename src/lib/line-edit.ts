import { clean } from "@/modules/creative/claim-text";
import { copyOf, MAX_EDITED_TEXT, photoReview, type SavedAd, textAt, withText } from "@/lib/photo-review";

/**
 * A merchant's own change of one line of a saved ad (Phase 7). The words are theirs: no model is called, no credit is used and no other
 * line changes. The new words are held to the same rules as the ad was when it was written (modules/campaigns/line-edit.ts), and every
 * change stays on record beside the ad. Pure; shared by the server, which enforces it, and the pages.
 */
export const LINE_EDITS_VERSION = 1 as const;

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields => (value && typeof value === "object" && !Array.isArray(value) ? value as Fields : {});

export interface LineEditRequest {
  /** The field, by the ID the final read uses: `headline`, `primaryText`, `hook_2.primary_text_hook`. */
  field: string;
  /** The line as the merchant saw it: one line of the main text, or all of any other field. */
  before: string;
  text: string;
  /** The merchant looked at the points about Meta's rules again. Needed when they had confirmed them for the earlier words. */
  confirmed?: boolean;
}
/** One change, as the brief keeps it. Written by the server alone. */
export interface LineEdit { field: string; before: string; after: string; by: string; at: string; confirmed?: true }

export type LineRefusal = "unknown_line" | "text_changed" | "text_missing" | "text_unchanged" | "text_too_long" | "has_question" | "confirm_first";
export const LINE_REFUSALS: Readonly<Record<LineRefusal, string>> = {
  unknown_line: "This ad doesn’t have that line.",
  text_changed: "This line was changed somewhere else. Reload the page to see it.",
  text_missing: "The ad needs this line, so it can’t be left empty.",
  text_unchanged: "The words are still the same.",
  text_too_long: "The new text is too long.",
  has_question: "Answer the question about this line first.",
  confirm_first: "Look at the points about Meta’s rules again for your new words.",
};

const FIELD = /^(headline|primaryText|description|copywriterNote|hook_[1-9]\.(on_screen_text|primary_text_hook|visual_cue))$/;
export const isLineField = (field: string): boolean => FIELD.test(field);
/** An ad can do without these. */
const OPTIONAL = new Set(["description", "copywriterNote"]);
/** The main text is read, and changed, a line at a time. Each other field is one line. */
const MANY_LINES = "primaryText";

const linesIn = (text: string) => text.split("\n");
const typed = (field: string, text: string) => (field === MANY_LINES ? text.normalize("NFC").replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n") : text.normalize("NFC").replace(/\s+/g, " ")).trim();
const same = (a: string, b: string) => a.normalize("NFC").trim() === b.normalize("NFC").trim();

export interface AppliedLine { ad: SavedAd; /** All of the field, before and after. */ change: { field: string; before: string; after: string }; edit: LineEdit }

/** What the change does to the ad. The rules for new wording are the caller's: they need the product's evidence. */
export function applyLineEdit(brief: { ad: SavedAd; data: unknown }, request: LineEditRequest, who: { by: string; at: string }): { ok: true; result: AppliedLine } | { ok: false; reason: LineRefusal } {
  const refuse = (reason: LineRefusal) => ({ ok: false as const, reason });
  const { field } = request, all = isLineField(field) ? textAt(brief.ad, field) : "", text = typed(field, request.text);
  // A line that was left out when the ad was checked can be written by the merchant, where an ad has room for it.
  if (!all.trim() && !(OPTIONAL.has(field) && !request.before.trim() && text)) return refuse(OPTIONAL.has(field) && request.before.trim() ? "text_changed" : "unknown_line");
  const whole = same(all, request.before), lines = linesIn(all), at = whole || field !== MANY_LINES ? -1 : lines.findIndex((line) => line.trim() !== "" && same(line, request.before));
  if (!whole && at < 0) return refuse("text_changed");
  if (text.length > MAX_EDITED_TEXT * (whole && field === MANY_LINES ? 3 : 1)) return refuse("text_too_long");
  const before = whole ? all : lines[at];
  if (same(before, text)) return refuse("text_unchanged");
  // What the photo may contradict has its own question, with its own answers.
  if (before.trim() && photoReview(brief).open.some(({ place, choices }) => (place ? [place] : choices).some((one) => one.field === field && (before.normalize("NFC").includes(one.text) || one.text.includes(before.normalize("NFC").trim()))))) return refuse("has_question");
  const after = whole ? text : typed(field, lines.flatMap((line, index) => (index === at ? (text ? [text] : []) : [line])).join("\n"));
  if (!clean(after).trim() && !OPTIONAL.has(field)) return refuse("text_missing");
  return { ok: true, result: { ad: withText(brief.ad, field, after), change: { field, before: all, after }, edit: { field, before, after: text, ...who, ...(request.confirmed ? { confirmed: true as const } : {}) } } };
}

/** Why nobody may change this line now, whatever the new words are. Null: it can be changed. */
export function lineRefusal(brief: { ad: SavedAd; data: unknown }, { field, before, text }: Pick<LineEditRequest, "field" | "before" | "text">): LineRefusal | null {
  if (!before.trim() || !text.trim()) return "text_missing";
  // Tried with other words, and which ones makes no difference here: how good new words are is for later.
  const tried = applyLineEdit(brief, { field, before, text: "Another line" }, { by: "", at: "" });
  if (!tried.ok && tried.reason !== "text_unchanged") return tried.reason;
  return text.length > MAX_EDITED_TEXT * 3 ? "text_too_long" : null;
}

export const lineEditsIn = (data: unknown): LineEdit[] => { const { edits } = fields(fields(data).line_edits); return Array.isArray(edits) ? edits as LineEdit[] : []; };

const HOOK = /^hook_([1-9])\.(.+)$/;
/** The brief's record with the change: the text wherever the record holds it, and the change after the earlier ones. */
export function recordLineEdit(data: unknown, { ad, change, edit }: AppliedLine, offerValidUntil: string | null = null): Fields {
  const saved = fields(data), insights = fields(saved.aiInsights), kept = fields(saved.line_edits), hook = HOOK.exec(change.field);
  const inHooks = (hooks: unknown) => (Array.isArray(hooks) ? hooks : []).map((one, index) => (hook && index === Number(hook[1]) - 1 && fields(one)[hook[2]] === change.before ? { ...fields(one), [hook[2]]: change.after } : one));
  const ends = [offerValidUntil, kept.offerValidUntil].filter((one): one is string => typeof one === "string" && one !== "").sort()[0];
  return {
    ...saved,
    ...(saved.generatedCopy ? { generatedCopy: { ...fields(saved.generatedCopy), ...copyOf(ad) } } : {}),
    ...(hook && saved.recovered_creative_hooks ? { recovered_creative_hooks: inHooks(saved.recovered_creative_hooks) } : {}),
    ...(hook && saved.creative_hooks ? { creative_hooks: inHooks(saved.creative_hooks) } : {}),
    ...(hook && insights.creative_hooks ? { aiInsights: { ...insights, creative_hooks: inHooks(insights.creative_hooks) } } : {}),
    // The offers new words state end too (lib/offer-validity.ts).
    line_edits: { version: LINE_EDITS_VERSION, edits: [...lineEditsIn(saved), edit], ...(ends ? { offerValidUntil: ends } : {}) },
  };
}

/** Whether this very change is the last one made to its line, as after a second click. */
export const isLineRecorded = ({ ad, data }: { ad: SavedAd; data: unknown }, request: LineEditRequest): boolean => {
  const text = typed(request.field, request.text), last = lineEditsIn(data).findLast((one) => one.field === request.field), now = textAt(ad, request.field);
  return last !== undefined && same(last.before, request.before) && last.after === text && (text === "" || now.includes(text));
};

/** What the server answers with, for a page that holds the brief itself. */
export interface SavedLine { copy: Omit<SavedAd, "hooks">; creative_hooks: SavedAd["hooks"]; line_edits: unknown }
