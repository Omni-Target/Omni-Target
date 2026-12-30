import { avoidedWordsIn, DEFAULT_BRAND_VOICE, withoutDashes, type BrandVoice } from "@/modules/creative/brand-voice";
import { checkClaims, claimMessage, claimRuleIds, isKeepable, mayKeep, neutralTitle, withNeutralTitle, type ClaimEvidence, type ClaimReview, type ClaimSurface, type ClaimText, type KeepRequest, type UnsupportedClaim } from "@/modules/creative/claims";
import { sentences } from "@/modules/creative/counting";
import { hasWords, isFlagged, type AdLine, type FinalRead, type Finding, type FlaggedText, type Rewrite } from "@/modules/creative/final-read";
import { metaWordingProblems, META_RULE_GUIDANCE, type MetaAdRules } from "@/modules/creative/meta-wording";
import type { CopyOutput, Correction, HookOutput } from "@/modules/creative/output-schema";
import { fieldLimitErrors, TEXT_LIMITS } from "@/modules/creative/structure";
import { getForbiddenSiblingProducts, repeatedHooks, sanitizeLeakedTokens, type CatalogItem, type TargetProductContext } from "@/lib/validate-brief";
import { normalizeCopyPunctuation, wordingErrors } from "./validate-copy";

/**
 * Targeted correction of a generated brief (Phase 6, task 6; owner decision 2026-12-26). Each problem belongs to one field,
 * so one bad line never costs the merchant the rest of the brief:
 *
 *  1. `reviewBrief` finds what is wrong, field by field.
 *  2. `correctionRequest` asks for new text for those fields alone, in one request. The model call is the caller's
 *     (`finishBrief` in lib/insights-engine.ts), and there is at most one.
 *  3. `applyCorrections` takes only the fields asked for. The model may ask to keep a line in which the rules found only a
 *     plain description, and code decides whether its reason holds. Everything else is corrected as before.
 *  4. `pruneBrief` leaves out what still breaks a rule: a restricted word of the product's own title, the sentence, else
 *     the field or the hook. A headline that cannot stay becomes the title or, where the title holds a restricted word,
 *     another permitted text. No usable brief is left only when no primary text or no hook can stay. Length and the
 *     brand's own avoided words never do that: such text stays, rather than cost the merchant the brief.
 *  5. The final read (modules/creative/final-read.ts) then points at lines whose meaning is wrong and writes them again.
 *     `applyRead` uses a rewrite that keeps every rule, and leaves the rest out in the same way (`BriefRules.flagged`).
 *
 * Pure: no model, clock or database.
 */

export interface BriefDraft {
  /** Null in the hooks-only recovery, whose copy is already saved. */
  copy: CopyOutput | null;
  hooks: HookOutput[];
  /** The lines the correction kept, and why. Every review checks each reason again. */
  kept?: readonly KeptLine[];
}

/** One line that stays although a rule found a plain description in it that the merchant did not give in those words. */
export interface KeptLine extends KeepRequest {
  /** Which kind of field, without the hook's number: that changes when an earlier hook is left out. */
  field: FieldKind;
  /** The whole field. Other text in the same field was not kept. */
  text: string;
  claims: Array<Pick<UnsupportedClaim, "claim" | "category">>;
}

export interface BriefRules {
  evidence: ClaimEvidence;
  /** The product, and the store's other products, whose names may not appear. */
  target: TargetProductContext;
  catalog: CatalogItem[];
  /** What Meta's rules ask of this product's ad (the Meta gate's answer); absent when no gate decides, as in the evaluation. */
  meta?: MetaAdRules;
  /** How the workspace wants its ads to sound; the defaults when absent. */
  voice?: BrandVoice;
  /** What the final read found in this very draft, and may not stay. */
  flagged?: readonly FlaggedText[];
}

type FieldKind = "headline" | "primaryText" | "description" | "copywriterNote" | "on_screen_text" | "primary_text_hook" | "visual_cue";

export interface FieldProblem {
  /** "headline", or "hook_2.on_screen_text". */
  field: string;
  ruleId: string;
  message: string;
  claim?: UnsupportedClaim;
  /** The hook repeats an earlier one: it is rewritten for this angle, or left out whole. */
  rewriteFor?: HookOutput["angle"];
  /** No rule of advertising: "short" is worth a correction, but no reason to leave anything out; "long", and a word the brand avoids ("voice"), are, where a brief remains. */
  mild?: "short" | "long" | "voice";
}

export interface BriefReview { claims: ClaimReview; problems: FieldProblem[] }

const COPY_FIELDS = ["headline", "primaryText", "description", "copywriterNote"] as const;
const HOOK_FIELDS = ["on_screen_text", "primary_text_hook", "visual_cue"] as const;
const SURFACES: Readonly<Record<FieldKind, ClaimSurface>> = {
  headline: "headline", primaryText: "primary_text", description: "description", copywriterNote: "writers_note",
  on_screen_text: "hook_on_screen_text", primary_text_hook: "hook_primary_text", visual_cue: "hook_visual_direction",
};
/** What each field is, for the model that corrects it. */
const ASKED_FOR: Readonly<Record<FieldKind, string>> = {
  headline: `the headline: a statement of at most ${TEXT_LIMITS.headlineWords} words`,
  primaryText: `the primary text: ${TEXT_LIMITS.primaryTextSentences.min} or ${TEXT_LIMITS.primaryTextSentences.max} sentences`,
  description: `the description: exactly 1 sentence of at most ${TEXT_LIMITS.descriptionWords} words`,
  copywriterNote: "the writer's note to the merchant: 1 sentence on why this copy suits the product and audience, with nothing about the campaign, its test or its budget, or about what people in this market know, own or have tried",
  on_screen_text: `the on-screen text: at most ${TEXT_LIMITS.hookOnScreenWords} words`,
  primary_text_hook: "the opening line of the hook's primary text: 1 or 2 sentences",
  visual_cue: `the visual direction for the film or photo: action, light and framing, at most ${TEXT_LIMITS.visualDirectionCharacters} characters`,
};

/** What a line of a field is asked to be. A long primary text is changed one paragraph at a time. */
export const askedFor = (field: string, part = false): string => (part ? "one paragraph of the primary text: 1 or 2 short sentences" : ASKED_FOR[kindOf(field)]);

const kindOf = (field: string) => field.split(".").at(-1) as FieldKind;
const isInternal = (kind: FieldKind) => kind === "visual_cue" || kind === "copywriterNote";
const hookField = (index: number, name: (typeof HOOK_FIELDS)[number]) => `hook_${index + 1}.${name}`;

/** Every line of a brief, by its ID. */
export function textsOf(draft: BriefDraft): AdLine[] {
  return [
    ...(draft.copy ? COPY_FIELDS.map((field) => ({ field, text: draft.copy![field] ?? "" })) : []),
    ...draft.hooks.flatMap((hook, index) => HOOK_FIELDS.map((name) => ({ field: hookField(index, name), text: hook[name] }))),
  ];
}

const claimText = (field: string, text: string): ClaimText => ({ field, surface: SURFACES[kindOf(field)], text });
/** The names no text may use, worked out once for a brief's product and catalogue, which stay the same while it is written. */
const forbiddenNames = new WeakMap<CatalogItem[], { target: TargetProductContext; names: readonly string[] }>();
function siblingNames({ target, catalog }: BriefRules): readonly string[] {
  const known = forbiddenNames.get(catalog);
  if (known?.target === target) return known.names;
  const names = getForbiddenSiblingProducts(target, catalog).map((item) => item.title);
  forbiddenNames.set(catalog, { target, names });
  return names;
}

/** The problems of Meta's own wording rules are named for the rule they break. */
const META_PROBLEM = "meta_";
export const isMetaProblem = ({ ruleId }: Pick<FieldProblem, "ruleId">) => ruleId.startsWith(META_PROBLEM);
/** The writer's note is for the merchant and is no part of the ad. */
const metaProblems = (field: string, text: string, rules: BriefRules): FieldProblem[] => (kindOf(field) === "copywriterNote" ? []
  : metaWordingProblems([claimText(field, text)], rules.meta?.textRules ?? [], rules.evidence.title)
    .map(({ rule, text: found }) => ({ field, ruleId: `${META_PROBLEM}${rule}`, message: `It says "${found}". ${META_RULE_GUIDANCE[rule]}` })));

/** Words the brand avoids, in the texts a customer reads. */
const voiceProblems = (field: string, text: string, { voice = DEFAULT_BRAND_VOICE, evidence }: BriefRules): FieldProblem[] =>
  avoidedWordsIn(text, voice, [evidence.title, evidence.brand ?? ""])
    .map((word) => ({ field, ruleId: "voice_avoided_word", message: `It uses "${word}", which this brand never uses. Say it another way.`, mild: "voice" as const }));

/** What one field breaks: what it may not say, then its limits. An omitted description or note breaks nothing. */
function fieldProblems(field: string, text: string, rules: BriefRules, siblings: readonly string[], kept: readonly KeptLine[] = []): FieldProblem[] {
  const kind = kindOf(field);
  const stays = (claim: UnsupportedClaim) => kept.some((line) => line.field === kind && line.text === text && mayKeep(claim, text, line, rules.evidence));
  if (!text.trim()) {
    return kind === "description" || kind === "copywriterNote" ? []
      : [{ field, ruleId: field.startsWith("hook_") ? "hook_text_missing" : "copy_text_missing", message: "It is missing. Write it." }];
  }
  return [
    ...checkClaims([claimText(field, text)], rules.evidence).unsupported.filter((claim) => !stays(claim)).map((claim) => ({ field, ruleId: `claim_${claim.category}`, message: claimMessage(claim), claim })),
    ...(rules.flagged ?? []).filter((one) => one.field === field && isFlagged(one, text)).map(({ quote, kind: found, category }) => ({
      field, ruleId: `read_${found}`, message: "The final read found that it may not say this.",
      claim: { surface: SURFACES[kind], field, claim: quote ?? text, category, reason: "not_in_evidence" as const },
    })),
    ...metaProblems(field, text, rules),
    ...(isInternal(kind) ? [] : [...wordingErrors(text, siblings).map((message) => ({ field, ruleId: "copy_wording", message })), ...voiceProblems(field, text, rules)]),
    ...(kind === "copywriterNote" || kind === "primary_text_hook" ? [] : fieldLimitErrors(kind, text)).map((rule) => ({
      field, ruleId: rule.id, message: rule.message,
      mild: kind === "primaryText" && sentences(text).length < TEXT_LIMITS.primaryTextSentences.min ? "short" as const : "long" as const,
    })),
  ];
}

/** Angles no hook uses yet, those that need no product fact first. The offer angle is never assigned: it needs an offer. */
function unusedAngles(hooks: readonly HookOutput[]): HookOutput["angle"][] {
  const angles: HookOutput["angle"][] = ["Problem / Friction", "Identity / Status", "Usability / Transformation", "Contrarian / Curiosity", "Material / Craftsmanship"];
  return angles.filter((angle) => !hooks.some((hook) => hook.angle === angle));
}

/**
 * A model's answer (or saved hooks) as a draft the rules can read: punctuation made calm, dashes replaced where the brand uses
 * none, another product's name taken out of a visual direction, and three hooks. An answer with more keeps the soundest; a missing one is an empty hook to write.
 */
export function openDraft(copy: CopyOutput | null, hooks: readonly HookOutput[], rules: BriefRules): BriefDraft {
  const names = [rules.evidence.title, rules.evidence.brand ?? ""];
  const dashes = (text: string) => (rules.voice?.emDashesAllowed ? text : withoutDashes(text, names));
  const calm = (text: string) => dashes(normalizeCopyPunctuation({ headline: text }).headline);
  const directions = sanitizeLeakedTokens({ target_product_title: rules.target.title, creative_hooks: [...hooks] }, rules.target, rules.catalog).creative_hooks;
  // Only a direction to the team: swapping a name in text customers read could make nonsense of it, so that is a problem to correct.
  const cleaned = hooks.map((hook, index) => ({
    ...hook, visual_cue: dashes(directions[index].visual_cue), on_screen_text: calm(hook.on_screen_text), primary_text_hook: calm(hook.primary_text_hook),
  }));
  const siblings = siblingNames(rules);
  const sound = (hook: HookOutput) => HOOK_FIELDS.every((name) => fieldProblems(hookField(0, name), hook[name], rules, siblings).length === 0);
  const kept = cleaned.length <= TEXT_LIMITS.hooks ? cleaned
    : [...cleaned.filter(sound), ...cleaned.filter((hook) => !sound(hook))].slice(0, TEXT_LIMITS.hooks);
  const missing = unusedAngles(kept).slice(0, TEXT_LIMITS.hooks - kept.length).map((angle): HookOutput => ({ angle, visual_cue: "", on_screen_text: "", primary_text_hook: "" }));
  const written = copy && normalizeCopyPunctuation(copy);
  return { copy: written && { ...written, ...Object.fromEntries(COPY_FIELDS.flatMap((field) => (written[field] ? [[field, dashes(written[field])]] : []))) }, hooks: [...kept, ...missing] };
}

export function reviewBrief(draft: BriefDraft, rules: BriefRules): BriefReview {
  const texts = textsOf(draft);
  const siblings = siblingNames(rules);
  const problems = texts.flatMap(({ field, text }) => fieldProblems(field, text, rules, siblings, draft.kept));

  const repeats = new Map<number, string>();
  draft.hooks.forEach((hook, index) => {
    if (draft.hooks.slice(0, index).some((earlier) => earlier.angle === hook.angle)) repeats.set(index, `It uses the angle "${hook.angle}" again.`);
  });
  for (const { later, shared } of repeatedHooks(draft.hooks, rules.target, rules.catalog, rules.evidence.brand)) {
    if (!repeats.has(later)) repeats.set(later, `It makes the same point as an earlier hook (${shared.slice(0, 4).join(", ")}).`);
  }
  const spare = unusedAngles(draft.hooks);
  for (const [index, reason] of repeats) {
    const rewriteFor = spare.shift() ?? draft.hooks[index].angle;
    problems.push(...HOOK_FIELDS.map((name) => ({
      field: hookField(index, name), ruleId: "hook_repeated", message: `${reason} Rewrite the hook for the angle "${rewriteFor}".`, rewriteFor,
    })));
  }
  return { claims: checkClaims(texts.filter(({ text }) => text.trim()).map(({ field, text }) => claimText(field, text)), rules.evidence), problems };
}

/**
 * What a person's new wording of a field breaks that the field did not break before it (owner decision D24), and when the offers it
 * states end. What the brief was saved with is not the edit's doing. A text that became short is no problem.
 */
export function reviewEdit(field: string, before: string, after: string, rules: BriefRules): { problems: FieldProblem[]; offerValidUntil: string | null } {
  const siblings = siblingNames(rules);
  const key = ({ ruleId, claim, message, mild }: FieldProblem) => `${ruleId}|${claim ? claim.claim.toLowerCase() : mild === "long" ? "" : message}`;
  const known = new Set(fieldProblems(field, before, rules, siblings).map(key));
  return {
    problems: fieldProblems(field, after, rules, siblings).filter((problem) => problem.mild !== "short" && !known.has(key(problem))),
    offerValidUntil: checkClaims([claimText(field, after)], rules.evidence).supported.flatMap((claim) => (claim.valid_until ? [claim.valid_until] : [])).sort()[0] ?? null,
  };
}

/** The outcome a review's problems make, and the rules they broke, for the attempt's record. Null when there are none. */
export function reviewOutcome(problems: readonly FieldProblem[]): { outcome: "claims_unsupported" | "style_rules_failed" | "hooks_unusable"; ruleIds: string[] } | null {
  if (!problems.length) return null;
  const claims = problems.flatMap((problem) => (problem.claim ? [problem.claim] : []));
  return {
    outcome: claims.length ? "claims_unsupported" : problems.every((problem) => problem.ruleId === "hook_text_missing") ? "hooks_unusable" : "style_rules_failed",
    ruleIds: [...new Set([...claimRuleIds({ unsupported: claims }), ...problems.map((problem) => problem.ruleId)])].sort(),
  };
}

/** Whether the model may ask to keep a field: nothing but plain description was found in it, and no other rule is broken. */
const mayBeKept = (field: string, problems: readonly FieldProblem[]): boolean =>
  problems.filter((problem) => problem.field === field).every(({ claim }) => claim !== undefined && isKeepable(claim));

/** Every field to correct, with its text, what is wrong with it and what it must be. */
export function correctionRequest(draft: BriefDraft, problems: readonly FieldProblem[]): string {
  const texts = textsOf(draft);
  const wrong = [...new Set(problems.map((problem) => problem.field))];
  const angleOf = (field: string) => problems.find((problem) => problem.field === field && problem.rewriteFor)?.rewriteFor ?? draft.hooks[Number(/^hook_(\d+)/.exec(field)?.[1]) - 1]?.angle;
  const fields = wrong.map((field) => {
    const text = texts.find((one) => one.field === field)!.text;
    return [
      `id: ${field}`,
      `This is ${ASKED_FOR[kindOf(field)]}.${angleOf(field) ? ` Hook angle: "${angleOf(field)}".` : ""}`,
      `Current text: ${text.trim() ? JSON.stringify(text) : "none"}`,
      ...problems.filter((problem) => problem.field === field).map((problem) => `Fix: ${problem.message}`),
      ...(mayBeKept(field, problems) ? ["You may keep this one, for one of the two reasons."] : []),
    ].join("\n");
  });
  const rest = texts.filter(({ field, text }) => text.trim() && !wrong.includes(field)).map(({ field, text }) => `${field}: ${JSON.stringify(text)}`);
  return [
    `Correct ${wrong.length === 1 ? "this field" : `these ${wrong.length} fields`}. Give one correction for each id, holding that field's whole new text.`,
    ...fields,
    ...(rest.length ? [`The rest of the brief stays as it is. Do not repeat or contradict it:\n${rest.join("\n")}`] : []),
  ].join("\n\n");
}

/**
 * The draft with the corrected fields. An ID that was not asked for, and an empty text, change nothing. A line the model asks
 * to keep stays as it is when the reason holds for everything found in it; otherwise its new text is used.
 */
export function applyCorrections(draft: BriefDraft, problems: readonly FieldProblem[], corrections: ReadonlyArray<Pick<Correction, "id" | "text"> & Partial<Correction>>, rules: BriefRules): BriefDraft {
  const asked = new Set(problems.map((problem) => problem.field));
  const texts = textsOf(draft);
  const kept = new Map<string, KeptLine>();
  for (const { id, keep = "no", quote = "" } of corrections) {
    if (keep === "no" || !asked.has(id) || !mayBeKept(id, problems)) continue;
    const { text } = texts.find(({ field }) => field === id)!;
    const claims = problems.flatMap((problem) => (problem.field === id && problem.claim ? [problem.claim] : []));
    if (claims.every((claim) => mayKeep(claim, text, { reason: keep, quote }, rules.evidence))) {
      kept.set(id, { field: kindOf(id), text, reason: keep, quote, claims: claims.map(({ claim, category }) => ({ claim, category })) });
    }
  }
  const given = new Map(corrections.filter(({ id, text }) => asked.has(id) && !kept.has(id) && text.trim()).map(({ id, text }) => [id, text.trim()]));
  const copy = draft.copy && { ...draft.copy, ...Object.fromEntries(COPY_FIELDS.filter((field) => given.has(field)).map((field) => [field, given.get(field)!])) };
  const hooks = draft.hooks.map((hook, index) => {
    const rewriteFor = problems.find((problem) => problem.rewriteFor && problem.field === hookField(index, "on_screen_text"))?.rewriteFor;
    // A repeated hook is replaced only as a whole: half of it under a new angle would make no sense.
    if (rewriteFor && !HOOK_FIELDS.every((name) => given.has(hookField(index, name)))) return hook;
    return {
      ...hook, ...(rewriteFor ? { angle: rewriteFor } : {}),
      ...Object.fromEntries(HOOK_FIELDS.filter((name) => given.has(hookField(index, name))).map((name) => [name, given.get(hookField(index, name))!])),
    };
  });
  return { ...openDraft(copy, hooks, rules), ...(kept.size ? { kept: [...kept.values()] } : {}) };
}

/** The draft with another text in one of its fields. */
function withLine(draft: BriefDraft, field: string, text: string): BriefDraft {
  if (!field.startsWith("hook_")) return { ...draft, copy: draft.copy && { ...draft.copy, [field]: text } };
  return { ...draft, hooks: draft.hooks.map((hook, index) => ({ ...hook, ...Object.fromEntries(HOOK_FIELDS.filter((name) => hookField(index, name) === field).map((name) => [name, text])) })) };
}
/** Punctuation and names made right, as in any answer of a model. */
const opened = ({ copy, hooks }: BriefDraft, rules: BriefRules): BriefDraft => openDraft(copy, hooks, rules);
const lineOf = (draft: BriefDraft, field: string): string => textsOf(draft).find((line) => line.field === field)?.text ?? "";

/** A doubt about the photo that no rewrite settled goes to the merchant (D24, lib/photo-review.ts). */
const asksMerchant = ({ certain, kind }: Finding) => kind === "contradicts_photo" && certain === "no";

/**
 * The brief after its final read (owner decision D25, 2026-12-29). For each reported line the reader's own rewrite is used when
 * it no longer has what was reported, keeps the merchant's own words that were only doubted, and breaks no rule. Otherwise the
 * reported words are left out, certain or not, with two exceptions: a doubt about the photo is the merchant's to settle, and a
 * mere doubt never costs the merchant the whole brief. What stays for either reason is recorded.
 */
export function applyRead(draft: BriefDraft, { flagged, doubts }: { flagged: readonly FlaggedText[]; doubts: readonly Finding[] }, rewrites: readonly Rewrite[], rules: BriefRules): { result: PrunedBrief; read: Pick<FinalRead, "rewritten" | "removed" | "doubts"> } {
  const rewritten: FinalRead["rewritten"] = [];
  let next = draft;
  for (const field of new Set(flagged.map((one) => one.field))) {
    const text = rewrites.find(({ line }) => line === field)?.text.trim();
    if (!text) continue;
    const before = lineOf(draft, field);
    const after = lineOf(opened(withLine(draft, field, text), rules), field);
    const about = flagged.filter((one) => one.field === field);
    const settled = about.filter((one) => !isFlagged(one, after));
    const usable = settled.length > 0 && about.every((one) => settled.includes(one) || asksMerchant(one.finding))
      && doubts.every(({ line, quote }) => line !== field || !hasWords(before, quote) || hasWords(after, quote))
      // A hook that now repeats another counts against the rewrite: the draft that was read had no such pair.
      && reviewBrief(withLine(next, field, after), rules).problems.every((problem) => problem.mild === "short" || (problem.field !== field && problem.ruleId !== "hook_repeated"));
    if (!usable) continue;
    next = withLine(next, field, after);
    rewritten.push({ field, before, after, findings: settled.map(({ finding }) => finding) });
  }

  const open = flagged.filter((one) => isFlagged(one, lineOf(next, one.field)));
  const certain = open.filter(({ finding }) => finding.certain === "yes");
  const unsure = open.filter(({ finding }) => finding.certain === "no" && !asksMerchant(finding));
  const all = pruneBrief(next, { ...rules, flagged: [...certain, ...unsure] });
  const removed = all.usable || !unsure.length ? [...certain, ...unsure] : certain;
  return {
    result: removed === certain ? pruneBrief(next, { ...rules, flagged: certain }) : all,
    read: {
      rewritten,
      removed: removed.map(({ field, quote, kind, finding: { certain: sure, why } }) => ({ field, quote, kind, certain: sure, why })),
      doubts: [...doubts, ...open.filter((one) => !removed.includes(one)).map(({ finding }) => finding)],
    },
  };
}

export interface Omission {
  field: string;
  /** The hook's angle, which names it whatever its place in the brief becomes. */
  angle?: HookOutput["angle"];
  /**
   * What was left out: only the restricted word of the product's title (`title_words`), some sentences, the field, or the
   * hook it belongs to. A headline is replaced by the exact title, or by another permitted text (`replaced_by_neutral`).
   */
  what: "title_words" | "sentences" | "field" | "hook" | "replaced_by_title" | "replaced_by_neutral";
  ruleIds: string[];
  /** The claims that could not stay. */
  claims: Array<Pick<UnsupportedClaim, "claim" | "category">>;
}

export type PrunedBrief =
  | { usable: true; draft: BriefDraft; omitted: Omission[]; claims: ClaimReview }
  | { usable: false; problems: FieldProblem[] };

/** Leaves out what still breaks a rule, and nothing else. Without a problem the draft comes back as it is. */
export function pruneBrief(draft: BriefDraft, rules: BriefRules): PrunedBrief {
  const strict = prune(draft, rules, ["short"]);
  return strict.usable ? strict : prune(draft, rules, ["short", "long", "voice"]);
}

function prune(draft: BriefDraft, rules: BriefRules, tolerated: ReadonlyArray<FieldProblem["mild"]>): PrunedBrief {
  const matters = (problem: FieldProblem) => !problem.mild || !tolerated.includes(problem.mild);
  const problems = reviewBrief(draft, rules).problems.filter(matters);
  const siblings = siblingNames(rules);
  const omitted: Omission[] = [];
  const wrong = (field: string) => problems.filter((problem) => problem.field === field);
  const omit = (field: string, what: Omission["what"], why: readonly FieldProblem[], angle?: HookOutput["angle"]) => omitted.push({
    field, ...(angle ? { angle } : {}), what, ruleIds: [...new Set(why.map((problem) => problem.ruleId))].sort(),
    claims: why.flatMap(({ claim }) => (claim ? [{ claim: claim.claim, category: claim.category }] : [])),
  });
  const passes = (field: string, text: string) => !fieldProblems(field, text, rules, siblings).some(matters);
  /** The text with only what may stay, and whether more than a word of the product's title went. */
  const permitted = (field: string, text: string): { text: string; what: "title_words" | "sentences" } => {
    const sound = (sentence: string) => fieldProblems(field, sentence, rules, siblings).every((problem) => !problem.claim && problem.ruleId !== "copy_wording" && !isMetaProblem(problem) && !(problem.mild === "voice" && matters(problem)));
    const all = sentences(text);
    const kept = all.map((sentence) => (sound(sentence) ? sentence : withNeutralTitle(sentence, rules.evidence))).filter(sound);
    // Over a limit, or wrong only as a whole: the last sentences go first.
    while (kept.length && !passes(field, kept.join(" "))) kept.pop();
    return { text: kept.join(" "), what: kept.length === all.length ? "title_words" : "sentences" };
  };

  const hooks = draft.hooks.flatMap((hook, index) => {
    const failing = HOOK_FIELDS.map((name) => ({ name, why: wrong(hookField(index, name)) })).filter(({ why }) => why.length)
      .map(({ name, why }) => ({ name, why, left: why.some((problem) => problem.rewriteFor) ? null : permitted(hookField(index, name), hook[name]) }));
    // A hook needs all three of its texts.
    if (failing.some(({ left }) => !left?.text)) {
      omit(`hook_${index + 1}`, "hook", failing.flatMap(({ why }) => why), hook.angle);
      return [];
    }
    for (const { name, why, left } of failing) omit(hookField(index, name), left!.what, why, hook.angle);
    return [{ ...hook, ...Object.fromEntries(failing.map(({ name, left }) => [name, left!.text])) }];
  });
  if (!hooks.length) return { usable: false, problems: problems.filter((problem) => problem.field.startsWith("hook_")) };

  const copy = draft.copy && { ...draft.copy };
  if (copy) {
    const headline = wrong("headline");
    if (headline.length) {
      const { title } = rules.evidence;
      const neutral = neutralTitle(rules.evidence);
      // Best first. Only a title that may not be stated, whatever its length, gives way to another text: its name without
      // the restricted word, or a line of this brief that passed. A name of one word says little, so it comes last.
      const titleStands = fieldProblems("headline", title, rules, siblings).every((problem) => problem.mild);
      const instead = ([
        ["title_words", withNeutralTitle(copy.headline, rules.evidence)],
        ["replaced_by_title", title],
        ...(titleStands ? [] : [neutral?.includes(" ") ? neutral : "", ...hooks.map((hook) => hook.on_screen_text), neutral ?? ""])
          .map((text) => ["replaced_by_neutral", text] as const),
      ] as const).find(([, text]) => text && passes("headline", text));
      if (!instead) return { usable: false, problems: headline };
      copy.headline = instead[1];
      omit("headline", instead[0], headline);
    }
    for (const field of ["primaryText", "description", "copywriterNote"] as const) {
      const why = wrong(field);
      if (!why.length) continue;
      const left = permitted(field, copy[field] ?? "");
      if (!left.text && field === "primaryText") return { usable: false, problems: why };
      if (field === "copywriterNote") copy.copywriterNote = left.text || null;
      else copy[field] = left.text;
      omit(field, left.text ? left.what : "field", why);
    }
  }

  const left = textsOf({ copy, hooks });
  const kept = draft.kept?.filter((line) => left.some(({ field, text }) => kindOf(field) === line.field && text === line.text));
  const pruned: BriefDraft = { copy, hooks, ...(kept ? { kept } : {}) };
  return { usable: true, draft: pruned, omitted, claims: reviewBrief(pruned, rules).claims };
}
