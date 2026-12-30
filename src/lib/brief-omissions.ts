import type { ClaimCategory } from "@/modules/creative/claim-rules";

/**
 * What a brief leaves out, and why, in the merchant's words (Phase 6, task 6; owner decision 2026-12-27). It reads the record
 * the brief already keeps (`corrections`, from brief-repair.ts). The review step, the brief page, the copied text and the
 * PDF show the same lines. A field that was only rewritten is not listed: nothing is missing from the brief.
 *
 * No rule name, pattern or policy text appears here, and nothing calls the merchant's statement wrong: a statement can be
 * true and still be one that this ad does not make.
 */
export const OMISSIONS_HEADING = "Left out of this ad";
export const MAX_OMISSION_LINES = 10;
export const MAX_OMISSION_LINE = 600;

const DOCUMENT = "An ad needs a supporting document to say this, and Omnitarget does not collect documents.";
const SHOPIFY = "This is used only when your product details in Shopify say exactly this. Add it there, then create a new brief.";
const UNMATCHED = "We could not match this to your product details or notes.";
const REASONS: Readonly<Record<ClaimCategory, string>> = {
  safety: DOCUMENT, health: DOCUMENT, certification: DOCUMENT, environmental: DOCUMENT,
  demand: "Ads from Omnitarget do not mention popularity, scarcity or customer opinions.",
  unclassified: "Ads from Omnitarget do not claim proof, or to be the best.",
  price: "Prices can change after an ad goes live, so the text does not give one.",
  offer: "An offer is used only when an active Shopify discount for this product has the same value and an end date.",
  store_policy: "A store policy is used only when your published Shopify policy says the same.",
  patent: SHOPIFY, award: SHOPIFY, origin: SHOPIFY, performance: SHOPIFY,
  compatibility: UNMATCHED, model_number: UNMATCHED, dimensions: UNMATCHED, materials: UNMATCHED, construction: UNMATCHED, durability: UNMATCHED, statement: UNMATCHED,
};
/** Why an ad does not make this kind of statement. */
export const omissionReason = (category: ClaimCategory): string => REASONS[category];
/** For wording that is no claim, by the rule it broke. Every other such rule is a limit. */
const WORDING: Readonly<Record<string, string>> = {
  copy_wording: "The wording did not suit this ad.", hook_repeated: "It repeated another hook.",
  copy_text_missing: "It was not finished.", hook_text_missing: "It was not finished.",
  voice_avoided_word: "It used a word from your list of words to avoid.",
};
const TOO_LONG = "It was too long for its place.";
/** A wording rule of Meta's for this product, whichever it was. */
const META_RULE = "Meta's rules for this product do not allow the wording.";

const FIELDS: ReadonlyMap<string, string> = new Map(Object.entries({
  headline: "the headline", primaryText: "the primary text", description: "the description", copywriterNote: "the note on this approach",
  on_screen_text: "the on-screen text", primary_text_hook: "the opening line", visual_cue: "the visual direction",
}));

type Fields = Record<string, unknown>;
const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const fields = (value: unknown): Fields => (value && typeof value === "object" && !Array.isArray(value) ? value as Fields : {});
const array = (value: unknown): unknown[] => (Array.isArray(value) ? value.slice(0, 40) : []);
const list = (words: readonly string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0] ?? "");
const quote = (words: readonly string[]) => list(words.map((word) => `“${word}”`));
const sentence = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

/** The recorded claims, each with the reason its kind is left out. */
const claimsOf = (value: unknown) => array(value).map(fields)
  .map((claim) => ({ said: text(claim.claim, 80), reason: Object.hasOwn(REASONS, text(claim.category, 40)) ? REASONS[claim.category as ClaimCategory] : "" }))
  .filter(({ said, reason }) => said && reason);

/** Why the merchant's own new wording cannot be saved, with the same reasons. `message` is the rule's, for wording that is no claim. */
export function wordingRefusal({ ruleId, message, claim }: { ruleId: string; message: string; claim?: { claim: string; category: ClaimCategory } }): string {
  if (claim) return `${quote([claim.claim])}: ${REASONS[claim.category]}`;
  if (ruleId.startsWith("meta_")) return META_RULE;
  if (ruleId !== "copy_wording") return message;
  const other = /^Sibling product reference detected: "(.*)"$/.exec(message);
  if (other) return `It names another product of your store: ${quote([other[1]])}.`;
  return message.startsWith("Exclamation mark") ? "Leave out the exclamation mark." : `Omnitarget's ads avoid this wording (${message}).`;
}

export interface SavedOmissions { corrections?: unknown; recovered_hooks_evidence?: unknown; recovered_creative_hooks?: unknown }

/**
 * One line for each reason, or none when nothing was left out. `hooks` are the hooks the brief shows, so a line can name one
 * by its number. Hooks written again later replace the first ones, and what was left out of those. An entry this cannot
 * read is skipped, never guessed.
 */
export function omissionLines(brief: SavedOmissions | null | undefined, productName: string, hooks: ReadonlyArray<{ angle: string }> | null | undefined): string[] {
  const corrections = fields(brief?.corrections);
  const first = array(corrections.omitted).map(fields);
  const omissions = array(brief?.recovered_creative_hooks).length
    ? [...first.filter((one) => !text(one.field, 80).startsWith("hook_")), ...array(fields(brief?.recovered_hooks_evidence).omitted).map(fields)]
    : first;

  const inName = (word: string) => productName.toLowerCase().includes(word.toLowerCase());
  const nameWords = claimsOf(corrections.titleWords).filter(({ said }) => inName(said));
  let otherHeadline = false;
  const byReason = new Map<string, string[]>();
  const add = (reason: string, item: string) => byReason.set(reason, [...(byReason.get(reason) ?? []), item]);

  for (const omission of omissions) {
    const [where, part] = text(omission.field, 80).split(".");
    const isHook = /^hook_\d+$/.test(where);
    const shown = isHook ? (hooks ?? []).findIndex((hook) => hook.angle === omission.angle) + 1 : 0;
    const name = FIELDS.get(isHook ? part : where);
    const place = !isHook ? name : !part ? "one creative hook" : name && `${name} of ${shown ? `hook ${shown}` : "a creative hook"}`;
    if (!place) continue;
    const whole = omission.what === "field" || omission.what === "hook";
    if (omission.what === "replaced_by_neutral") otherHeadline = true;
    const now = omission.what === "replaced_by_title" ? " (your product's name is the headline)" : omission.what === "replaced_by_neutral" ? " (it has another text)" : "";

    const claims = claimsOf(omission.claims);
    for (const reason of new Set(claims.map((claim) => claim.reason))) {
      const said = [...new Map(claims.filter((claim) => claim.reason === reason).map((claim) => [claim.said.toLowerCase(), claim.said])).values()]
        // The words of the product's own name have their own line, below.
        .filter((word) => whole || !nameWords.length || !inName(word));
      if (said.length) add(reason, whole ? `${place}, which said ${quote(said)}` : `${quote(said)} in ${place}${now}`);
    }
    if (!claims.length) {
      const ids = array(omission.ruleIds).filter((id): id is string => typeof id === "string");
      const rule = ids.find((id) => Object.hasOwn(WORDING, id));
      add(ids.some((id) => id.startsWith("meta_")) ? META_RULE : rule ? WORDING[rule] : TOO_LONG, whole ? place : `part of ${place}${now}`);
    }
  }

  const items = (all: readonly string[]) => list([...new Set(all)].map((item) => (
    item.startsWith("one creative hook") && all.filter((one) => one === item).length > 1 ? item.replace("one creative hook", "two creative hooks") : item)));
  return [
    ...[...new Set(nameWords.map(({ reason }) => reason))].map((reason) =>
      `Your product's name includes ${quote(nameWords.filter((word) => word.reason === reason).map(({ said }) => said))}. ${reason} The ad describes the product without it${otherHeadline ? ", in the headline too" : ""}. The name in your store has not changed.`),
    ...[...byReason].map(([reason, all]) => `${sentence(items(all))}. ${reason}`),
  ].slice(0, MAX_OMISSION_LINES).map((line) => (line.length > MAX_OMISSION_LINE ? `${line.slice(0, MAX_OMISSION_LINE - 1)}…` : line));
}
