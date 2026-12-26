import { checkClaims, claimMessage, claimRuleIds, type ClaimEvidence, type ClaimReview, type ClaimSurface, type ClaimText, type UnsupportedClaim } from "@/modules/creative/claims";
import { sentences } from "@/modules/creative/counting";
import type { CopyOutput, HookOutput } from "@/modules/creative/output-schema";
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
 *  3. `applyCorrections` takes only the fields asked for.
 *  4. `pruneBrief` leaves out what still breaks a rule: the sentence, else the field or the hook, never part of a
 *     sentence. No usable brief is left only when the headline, the primary text or every hook would be missing. Length
 *     alone never does that: text that is only too long stays, rather than cost the merchant the brief.
 *
 * Pure: no model, clock or database.
 */

export interface BriefDraft {
  /** Null in the hooks-only recovery, whose copy is already saved. */
  copy: CopyOutput | null;
  hooks: HookOutput[];
}

export interface BriefRules {
  evidence: ClaimEvidence;
  /** The product, and the store's other products, whose names may not appear. */
  target: TargetProductContext;
  catalog: CatalogItem[];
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
  /** Only a length: "short" is worth a correction, but no reason to leave anything out; "long" is, where a brief remains. */
  length?: "short" | "long";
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
  copywriterNote: "the writer's note to the merchant: 1 sentence on why this copy suits the product and audience",
  on_screen_text: `the on-screen text: at most ${TEXT_LIMITS.hookOnScreenWords} words`,
  primary_text_hook: "the opening line of the hook's primary text: 1 or 2 sentences",
  visual_cue: `the visual direction for the film or photo: action, light and framing, at most ${TEXT_LIMITS.visualDirectionCharacters} characters`,
};

const kindOf = (field: string) => field.split(".").at(-1) as FieldKind;
const isInternal = (kind: FieldKind) => kind === "visual_cue" || kind === "copywriterNote";
const hookField = (index: number, name: (typeof HOOK_FIELDS)[number]) => `hook_${index + 1}.${name}`;

function textsOf(draft: BriefDraft): Array<{ field: string; text: string }> {
  return [
    ...(draft.copy ? COPY_FIELDS.map((field) => ({ field, text: draft.copy![field] ?? "" })) : []),
    ...draft.hooks.flatMap((hook, index) => HOOK_FIELDS.map((name) => ({ field: hookField(index, name), text: hook[name] }))),
  ];
}

const claimText = (field: string, text: string): ClaimText => ({ field, surface: SURFACES[kindOf(field)], text });
const siblingNames = (rules: BriefRules) => getForbiddenSiblingProducts(rules.target, rules.catalog).map((item) => item.title);

/** What one field breaks: what it may not say, then its limits. An omitted description or note breaks nothing. */
function fieldProblems(field: string, text: string, rules: BriefRules, siblings: readonly string[]): FieldProblem[] {
  const kind = kindOf(field);
  if (!text.trim()) {
    return kind === "description" || kind === "copywriterNote" ? []
      : [{ field, ruleId: field.startsWith("hook_") ? "hook_text_missing" : "copy_text_missing", message: "It is missing. Write it." }];
  }
  return [
    ...checkClaims([claimText(field, text)], rules.evidence).unsupported.map((claim) => ({ field, ruleId: `claim_${claim.category}`, message: claimMessage(claim), claim })),
    ...(isInternal(kind) ? [] : wordingErrors(text, siblings).map((message) => ({ field, ruleId: "copy_wording", message }))),
    ...(kind === "copywriterNote" || kind === "primary_text_hook" ? [] : fieldLimitErrors(kind, text)).map((rule) => ({
      field, ruleId: rule.id, message: rule.message,
      length: kind === "primaryText" && sentences(text).length < TEXT_LIMITS.primaryTextSentences.min ? "short" as const : "long" as const,
    })),
  ];
}

/** Angles no hook uses yet, those that need no product fact first. The offer angle is never assigned: it needs an offer. */
function unusedAngles(hooks: readonly HookOutput[]): HookOutput["angle"][] {
  const angles: HookOutput["angle"][] = ["Problem / Friction", "Identity / Status", "Usability / Transformation", "Contrarian / Curiosity", "Material / Craftsmanship"];
  return angles.filter((angle) => !hooks.some((hook) => hook.angle === angle));
}

/**
 * A model's answer (or saved hooks) as a draft the rules can read: punctuation made calm, another product's name taken out
 * of a visual direction, and three hooks. An answer with more keeps the soundest; a missing one is an empty hook to write.
 */
export function openDraft(copy: CopyOutput | null, hooks: readonly HookOutput[], rules: BriefRules): BriefDraft {
  const calm = (text: string) => normalizeCopyPunctuation({ headline: text }).headline;
  const directions = sanitizeLeakedTokens({ target_product_title: rules.target.title, creative_hooks: [...hooks] }, rules.target, rules.catalog).creative_hooks;
  // Only a direction to the team: swapping a name in text customers read could make nonsense of it, so that is a problem to correct.
  const cleaned = hooks.map((hook, index) => ({
    ...hook, visual_cue: directions[index].visual_cue, on_screen_text: calm(hook.on_screen_text), primary_text_hook: calm(hook.primary_text_hook),
  }));
  const siblings = siblingNames(rules);
  const sound = (hook: HookOutput) => HOOK_FIELDS.every((name) => fieldProblems(hookField(0, name), hook[name], rules, siblings).length === 0);
  const kept = cleaned.length <= TEXT_LIMITS.hooks ? cleaned
    : [...cleaned.filter(sound), ...cleaned.filter((hook) => !sound(hook))].slice(0, TEXT_LIMITS.hooks);
  const missing = unusedAngles(kept).slice(0, TEXT_LIMITS.hooks - kept.length).map((angle): HookOutput => ({ angle, visual_cue: "", on_screen_text: "", primary_text_hook: "" }));
  return { copy: copy && normalizeCopyPunctuation(copy), hooks: [...kept, ...missing] };
}

export function reviewBrief(draft: BriefDraft, rules: BriefRules): BriefReview {
  const texts = textsOf(draft);
  const siblings = siblingNames(rules);
  const problems = texts.flatMap(({ field, text }) => fieldProblems(field, text, rules, siblings));

  const repeats = new Map<number, string>();
  draft.hooks.forEach((hook, index) => {
    if (draft.hooks.slice(0, index).some((earlier) => earlier.angle === hook.angle)) repeats.set(index, `It uses the angle "${hook.angle}" again.`);
  });
  for (const { later, shared } of repeatedHooks(draft.hooks, rules.target, rules.catalog)) {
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

/** The outcome a review's problems make, and the rules they broke, for the attempt's record. Null when there are none. */
export function reviewOutcome(problems: readonly FieldProblem[]): { outcome: "claims_unsupported" | "style_rules_failed" | "hooks_unusable"; ruleIds: string[] } | null {
  if (!problems.length) return null;
  const claims = problems.flatMap((problem) => (problem.claim ? [problem.claim] : []));
  return {
    outcome: claims.length ? "claims_unsupported" : problems.every((problem) => problem.ruleId === "hook_text_missing") ? "hooks_unusable" : "style_rules_failed",
    ruleIds: [...new Set([...claimRuleIds({ unsupported: claims }), ...problems.map((problem) => problem.ruleId)])].sort(),
  };
}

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
    ].join("\n");
  });
  const rest = texts.filter(({ field, text }) => text.trim() && !wrong.includes(field)).map(({ field, text }) => `${field}: ${JSON.stringify(text)}`);
  return [
    `Correct ${wrong.length === 1 ? "this field" : `these ${wrong.length} fields`}. Give one correction for each id, holding that field's whole new text.`,
    ...fields,
    ...(rest.length ? [`The rest of the brief stays as it is. Do not repeat or contradict it:\n${rest.join("\n")}`] : []),
  ].join("\n\n");
}

/** The draft with the corrected fields. An ID that was not asked for, and an empty text, change nothing. */
export function applyCorrections(draft: BriefDraft, problems: readonly FieldProblem[], corrections: ReadonlyArray<{ id: string; text: string }>, rules: BriefRules): BriefDraft {
  const asked = new Set(problems.map((problem) => problem.field));
  const given = new Map(corrections.filter(({ id, text }) => asked.has(id) && text.trim()).map(({ id, text }) => [id, text.trim()]));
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
  return openDraft(copy, hooks, rules);
}

export interface Omission {
  field: string;
  /** What was left out: some of its sentences, the field, or the hook it belongs to; or the headline became the title. */
  what: "sentences" | "field" | "hook" | "replaced_by_title";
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
  return strict.usable ? strict : prune(draft, rules, ["short", "long"]);
}

function prune(draft: BriefDraft, rules: BriefRules, tolerated: ReadonlyArray<FieldProblem["length"]>): PrunedBrief {
  const matters = (problem: FieldProblem) => !problem.length || !tolerated.includes(problem.length);
  const problems = reviewBrief(draft, rules).problems.filter(matters);
  const siblings = siblingNames(rules);
  const omitted: Omission[] = [];
  const wrong = (field: string) => problems.filter((problem) => problem.field === field);
  const omit = (field: string, what: Omission["what"], why: readonly FieldProblem[]) => omitted.push({
    field, what, ruleIds: [...new Set(why.map((problem) => problem.ruleId))].sort(),
    claims: why.flatMap(({ claim }) => (claim ? [{ claim: claim.claim, category: claim.category }] : [])),
  });
  const passes = (field: string, text: string) => !fieldProblems(field, text, rules, siblings).some(matters);
  const withoutWrongSentences = (field: string, text: string): string => {
    const kept = sentences(text).filter((sentence) => fieldProblems(field, sentence, rules, siblings).every((problem) => !problem.claim && problem.ruleId !== "copy_wording"));
    // Over a limit, or wrong only as a whole: the last sentences go first.
    while (kept.length && !passes(field, kept.join(" "))) kept.pop();
    return kept.join(" ");
  };

  const copy = draft.copy && { ...draft.copy };
  if (copy) {
    const headline = wrong("headline");
    if (headline.length) {
      if (!passes("headline", rules.evidence.title)) return { usable: false, problems: headline };
      copy.headline = rules.evidence.title;
      omit("headline", "replaced_by_title", headline);
    }
    for (const field of ["primaryText", "description", "copywriterNote"] as const) {
      const why = wrong(field);
      if (!why.length) continue;
      const kept = withoutWrongSentences(field, copy[field] ?? "");
      if (!kept && field === "primaryText") return { usable: false, problems: why };
      if (field === "copywriterNote") copy.copywriterNote = kept || null;
      else copy[field] = kept;
      omit(field, kept ? "sentences" : "field", why);
    }
  }

  const hooks = draft.hooks.flatMap((hook, index) => {
    const failing = HOOK_FIELDS.map((name) => ({ name, why: wrong(hookField(index, name)) })).filter(({ why }) => why.length);
    const kept = { ...hook };
    for (const { name, why } of failing) kept[name] = why.some((problem) => problem.rewriteFor) ? "" : withoutWrongSentences(hookField(index, name), hook[name]);
    // A hook needs all three of its texts.
    if (failing.some(({ name }) => !kept[name])) {
      omit(`hook_${index + 1}`, "hook", failing.flatMap(({ why }) => why));
      return [];
    }
    for (const { name, why } of failing) omit(hookField(index, name), "sentences", why);
    return [kept];
  });
  if (!hooks.length) return { usable: false, problems: problems.filter((problem) => problem.field.startsWith("hook_")) };

  const pruned = { copy, hooks };
  return { usable: true, draft: pruned, omitted, claims: reviewBrief(pruned, rules).claims };
}
