import { z } from "zod";
import { responseContract, type ResponseContract } from "@/platform/ai/structured-output";
import { CLAIM_GUIDANCE, type ClaimCategory } from "./claim-rules";
import { clean } from "./claim-text";
import type { ClaimEvidence } from "./claims";
import { sentences } from "./counting";

/**
 * The final read (Phase 6; owner decision D21, 2026-12-28). A stronger model than the writer reads the finished ad beside what
 * the merchant says, because the claim rules find words and miss a line whose meaning is wrong. It only points at lines. Code
 * decides (`flaggedBy`), and can only leave text out (`pruneBrief`), so nothing enters the ad that was not read. It approves
 * nothing: a line it does not mention is still held to every rule.
 *
 * When the brief was written from a photo, the reader gets that same photo (owner decision 2026-12-29). It can only show a
 * line to be wrong, never support one. Without a photo the reader has the text alone, as in version 1.
 *
 * Pure: the call is the caller's (`finishBrief` in lib/insights-engine.ts).
 */
/** 2: the record says whether the reader had the photo. */
export const FINAL_READ_VERSION = 2 as const;

/** What a reported line does, and the claim category whose reason the merchant sees when it is left out. */
const KINDS = {
  not_in_shop_text: "statement",
  contradicts_shop: "statement",
  other_products: "statement",
  customer_opinion: "demand",
  popularity: "demand",
  safety_or_health: "health",
  certification: "certification",
  environment_or_ethics: "environmental",
  price: "price",
  contradicts_photo: "statement",
} as const satisfies Record<string, ClaimCategory>;
export type FindingKind = keyof typeof KINDS;
const KIND_NAMES = Object.keys(KINDS) as FindingKind[];

const HOOK_TEXTS = ["on_screen_text", "primary_text_hook", "visual_cue"] as const;
/** Every line a brief can have. One fixed list, so the answer's format is the same for every brief. */
const LINES = ["headline", "primaryText", "description", "copywriterNote", ...[1, 2, 3].flatMap((hook) => HOOK_TEXTS.map((text) => `hook_${hook}.${text}`))] as [string, ...string[]];

export interface Finding {
  /** The line's ID, as it was shown. */
  line: string;
  /** The words, as they stand in the line. */
  quote: string;
  kind: FindingKind;
  /** "no": a careful reader could go either way. Such a line stays, and is recorded. */
  certain: "yes" | "no";
  why: string;
}

const contractOf = (kinds: readonly FindingKind[]): ResponseContract<{ findings: Finding[] }> => responseContract<{ findings: Finding[] }>(
  z.strictObject({ findings: z.array(z.strictObject({ line: z.enum(LINES), quote: z.string(), kind: z.enum(kinds), certain: z.enum(["yes", "no"]), why: z.string() })) }),
);
export const FINAL_READ_CONTRACT = contractOf(KIND_NAMES.filter((kind) => kind !== "contradicts_photo"));
/** The same answer, with the one kind that needs a photo. */
export const PHOTO_READ_CONTRACT = contractOf(KIND_NAMES);

const PHOTO_RULES = `THE PRODUCT'S PHOTO
The image is the merchant's own photo of this product, the one the writer had. It has one use here: to catch a line that it shows to be untrue.
- contradicts_photo: what a line says about the product can be seen to be wrong in the photo, such as its shape, its length, how it sits, where it ends or a part it has. In why, name what the photo shows.
The photo never supports a line. Something that can be seen there and is not in the merchant's words is still not_in_shop_text.
It is no contradiction when the photo does not show the thing or cannot settle it: another side, a feel, a measurement, a shade that the light can change, another colour or option of the product, or something folded, covered or out of the picture. Nor when a line imagines another person, place, moment or outfit: the ad is filmed anew.
Where the photo and the merchant's own words disagree, the merchant's words stand: certain is "no".

`;

const systemWith = (photoRules: string) => `You are the last reader of a finished Meta ad, before the store owner sees it. You did not write it. Read every line beside what the merchant says about the product, and report each line that says something it may not say. You write no ad text and suggest none. Most ads have nothing to report: then the list is empty.

For each line, ask one question. Would a shopper who reads it now believe something about this product, about other products or about other people that the merchant did not say, or that the writer's rules below keep out?

WHAT TO REPORT, BY KIND
- not_in_shop_text: a fact about the product that the merchant does not give, or gives less strongly: a material, a feature, its fit, a figure, a part that comes with it, a use, a result. Also one that is only inferred: that a product is sold in several sizes does not say how it fits.
- contradicts_shop: the merchant says otherwise.
- other_products: what other products are like or lack, said or clearly hinted.
- customer_opinion: anyone, real or invented, who gives a verdict on the product, tells how it did for them, or how they changed their mind about it: "I was sure I'd hate it, then it turned out lovely".
- popularity: what people choose, how many buy it, or that it is running out.
- safety_or_health, certification, environment_or_ethics, price: what the rules below keep out even when the merchant says it.

WHAT NOT TO REPORT
- An imagined scene, person, place, mood, joke or question, and the things around the product in it.
- A person in the scene who talks about the moment, or uses the product as the merchant describes.
- What the merchant says, in other words, and what plainly follows from it.
- A discount that is listed as an offer that may be stated.
- Ordinary advertising language that states no fact, such as "make it part of your morning".
- Style, taste, length, grammar, or something the ad leaves unsaid.

Shoppers never see a visual_cue (a direction for whoever films it) or the copywriterNote (a note to the merchant). Report one only when it states something untrue about the product, or has the product do something the merchant does not say it does.

certain: "yes" when the line does it on any fair reading. "no" when a careful reader could go either way. A line reported with "yes" is taken out of the ad. An untrue line that stays costs the merchant trust, and a harmless line that goes costs them a good ad.
quote: the shortest run of words that does it, copied exactly from the line.
why: at most 15 plain words. Name what the merchant does or does not say.

${photoRules}THE RULES THE WRITER WAS GIVEN
${CLAIM_GUIDANCE}`;
export const FINAL_READ_SYSTEM = systemWith("");
export const PHOTO_READ_SYSTEM = systemWith(PHOTO_RULES);

export interface AdLine { field: string; text: string }

const plain = (text: string) => clean(text).toLowerCase().replace(/[^\p{L}\p{N}%]+/gu, " ").trim();
const holds = (text: string, words: string) => words !== "" && ` ${text} `.includes(` ${words} `);

/** The finished ad as the reader sees it, after what the merchant says. Notes that only repeat it, as an unchanged description does, are not sent twice. */
export function finalReadRequest(facts: string, evidence: ClaimEvidence, lines: readonly AdLine[]): string {
  const shop = evidence.merchant.filter(({ source }) => source !== "notes").map(({ text }) => plain(text));
  const notes = evidence.merchant.filter(({ source, text }) => source === "notes" && plain(text) && !shop.some((said) => holds(said, plain(text)))).map(({ text }) => text.trim());
  return [
    facts,
    `Brand: ${evidence.brand?.trim() || "Not recorded"}`,
    `The merchant's notes for this brief: ${notes.join("\n") || "None beyond the above"}`,
    `The finished ad, line by line:\n${lines.filter(({ text }) => text.trim()).map(({ field, text }) => `${field}: ${JSON.stringify(text)}`).join("\n")}`,
  ].join("\n\n");
}

/** Text that must leave the ad: these sentences of the field, and any other of it that has the quote. */
export interface FlaggedText {
  field: string;
  /** The words, or null when the line does not have them. */
  quote: string | null;
  /** As `plain` reads them. */
  sentences: readonly string[];
  kind: FindingKind;
  category: ClaimCategory;
  why: string;
}

/** What the brief records of its final read: what it took out, and what it only doubted, which is still in the ad. */
export interface FinalRead { version: typeof FINAL_READ_VERSION; /** Whether the reader had the photo. */ photo: boolean; removed: Array<Pick<FlaggedText, "field" | "quote" | "kind" | "why">>; doubts: Finding[] }

/** Whether this text of the same field has something that was flagged. */
export const isFlagged = (flagged: FlaggedText, text: string): boolean =>
  sentences(text).some((sentence) => flagged.sentences.includes(plain(sentence))) || (flagged.quote !== null && holds(plain(text), plain(flagged.quote)));

/** The line's sentences the words stand in, both when they run over two, or null when they are not there. */
function sentencesWith(all: readonly string[], words: string): string[] | null {
  const at = words ? ` ${all.join(" ")} `.indexOf(` ${words} `) : -1;
  if (at < 0) return null;
  let next = 0;
  return all.filter((sentence) => {
    const start = next;
    next += sentence.length + 1;
    return start < at + words.length && at < start + sentence.length;
  });
}

/** From this many words on, a run the merchant uses exactly is the merchant's statement. One shared word shows nothing. */
const SAME_WORDS = 3;
/** What the merchant's own words outweigh. */
const MERCHANT_DECIDES: ReadonlySet<FindingKind> = new Set(["not_in_shop_text", "contradicts_photo"]);

/**
 * What the reader's findings do. A certain one is left out, and any other is only recorded. A finding never unlocks anything.
 *  - "Not in the shop's text", and "the photo shows otherwise", are only recorded when the merchant uses those very words. The
 *    product's and the brand's own names are never flagged: the name rules have already decided those.
 *  - A quote that is not in its line may be a slip in copying, so the whole line goes rather than stay with a certain finding.
 */
export function flaggedBy(findings: readonly Finding[], lines: readonly AdLine[], evidence: ClaimEvidence): { flagged: FlaggedText[]; doubts: Finding[] } {
  const said = evidence.merchant.map(({ text }) => plain(text));
  const names = [evidence.title, evidence.brand ?? ""].map(plain);
  const flagged: FlaggedText[] = [];
  const doubts: Finding[] = [];
  for (const finding of findings) {
    const line = lines.find(({ field, text }) => field === finding.line && text.trim());
    if (!line) continue;
    const words = plain(finding.quote);
    const name = names.some((one) => holds(one, words) || holds(one, plain(line.text)));
    const own = MERCHANT_DECIDES.has(finding.kind) && words.split(" ").length >= SAME_WORDS && said.some((text) => holds(text, words));
    if (finding.certain === "no" || name || own) { doubts.push(finding); continue; }
    const all = sentences(line.text).map(plain);
    const found = sentencesWith(all, words);
    flagged.push({ field: line.field, quote: found && finding.quote.trim(), sentences: found ?? all, kind: finding.kind, category: KINDS[finding.kind], why: finding.why });
  }
  return { flagged, doubts };
}
