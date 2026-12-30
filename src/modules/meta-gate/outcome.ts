import { z } from "zod";
import { countryName } from "@/lib/brief-assessment";
import type { MetaAnswer, MetaEligibility, MetaOutcome, MetaPermission, MetaQuestion, MetaRuleLink } from "@/lib/meta-eligibility";
import { countriesOf, limitsSupport, MERCHANT_CHECKED_RULES, merchantRulesOf, textRulesOf, type PolicyConstraint } from "./limits";
import type { AreaAssessment, OutstandingRequirement, PolicyAssessment } from "@/modules/policy/contract";
import type { CurrentAnswer, OwnerQuestions } from "@/modules/policy/owner";

/**
 * A Meta policy assessment in the merchant's words (owner decision OA-5, 2026-12-27): which of the outcomes it is, what
 * that means, and what the merchant can do next. Every held product gets an honest next step, also when no question could
 * settle it. It decides nothing: the decision is the policy engine's, and the rules, questions and links are the active
 * ruleset's own. Nothing here is Meta's approval. Pure: no I/O, no clock.
 */

const NOT_APPROVAL = "This is not Meta's approval: Meta reviews every ad itself.";
const NOT_PROHIBITED = "This doesn't mean that Meta bans the product.";

/** The subject of each area of the ruleset, in ordinary words. */
export const AREA_SUBJECTS: Readonly<Record<string, string>> = Object.freeze({
  alcohol: "alcohol",
  tobacco: "tobacco and nicotine",
  weapons: "weapons",
  drugs: "drugs and medicines",
  health_wellness: "health and wellness",
  animals: "animals and endangered species",
  body_parts: "human body parts and fluids",
  prohibited_documents: "fake or restricted documents and goods",
  signal_disruption: "signal jammers",
  hazardous_goods: "hazardous goods",
  historical_artifacts: "historical artefacts",
  financial_insurance: "financial and insurance products",
  gambling: "gambling and betting",
  cryptocurrency: "cryptocurrency",
  dating: "dating",
  addiction_treatment: "addiction treatment",
  social_issues_elections_politics: "politics and social issues",
  housing: "housing",
  employment: "jobs and recruitment",
});
const subjectOf = (area: string) => AREA_SUBJECTS[area] ?? area.replaceAll("_", " ");

/** The five wording rules that code checks on the finished brief (creative/meta-wording.ts), as conditions. */
export const CODE_CHECKED_RULES: Readonly<Record<string, string>> = Object.freeze({
  no_cure_claims_11_diseases: "The ad must not claim to cure a disease.",
  no_wearable_only_weight_claims: "The ad must not say that wearing something is enough to lose weight.",
  no_health_claims_cannabis: "The ad must not make health claims about CBD or cannabis.",
  no_weapon_offered: "The ad must not offer a weapon for sale.",
  no_alcohol_depiction: "The ad must not show or describe alcohol.",
});

/** What the photo or video must keep to (the ruleset's creative warnings). The other two are among the merchant's own checks. */
export const PICTURE_RULES: Readonly<Record<string, string>> = Object.freeze({
  cw_no_alcohol_imagery: "It must not show alcohol or people drinking it.",
  cw_weapons_context: "It must not show weapons in a violent setting.",
  cw_before_after_18: "Before-and-after pictures may be shown only to people aged 18 or over.",
  cw_revealing_clothing_18: "Revealing clothing or suggestive poses should be shown only to people aged 18 or over.",
});
const MERCHANT_CHECKED_PICTURES = new Set(["cw_no_pinching", "cw_no_inferiority"]);

const TEMPLATES: Readonly<Record<string, (issuer: readonly string[]) => string>> = Object.freeze({
  external_product_approval: (issuer) => `Approval of the product by the ${issuer.join(" or the ")}.`,
  meta_authorisation_and_certification: () => "LegitScript certification and Meta's authorisation.",
  meta_advertiser_verification: () => "Meta's check of who you or your business are.",
  financial_regulatory_licence: () => "A licence from your financial regulator, where one is needed.",
  us_investment_brokerage_or_adviser: () => "For ads in the United States: a brokerage or adviser that Meta has verified.",
  meta_authorisation: () => "Meta's authorisation of your ad account.",
  meta_siep_authorisation: () => "Meta's authorisation to run ads about social issues, elections or politics.",
  meta_written_permission: () => "Meta's written permission.",
  meta_written_permission_and_regulatory_licence: () => "Meta's written permission and a licence from a recognised financial regulator.",
});
const CAMPAIGN_CATEGORIES: Readonly<Record<string, string>> = Object.freeze({
  financial_products_services: "financial products and services",
  issues_elections_politics: "social issues, elections or politics",
  housing: "housing",
  employment: "employment",
});

function requirementText(requirement: OutstandingRequirement): string {
  if (requirement.kind === "external_authorisation") return TEMPLATES[requirement.template]?.(requirement.issuer) ?? "A requirement of Meta's that we can't check yet.";
  if (requirement.kind === "sac_candidate") return `A campaign that declares Meta's special ad category for ${CAMPAIGN_CATEGORIES[requirement.group] ?? "this kind of product"}. We can't set that yet.`;
  return "A condition of Meta's that we can't apply yet.";
}

/** The permissions a merchant can hold and note down, each once: the same one can be asked for by several rules. */
function permissionsOf(requirements: readonly OutstandingRequirement[]): MetaPermission[] {
  const found = new Map<string, MetaPermission>();
  for (const requirement of requirements) {
    if (requirement.kind !== "external_authorisation") continue;
    const { template, holder_type, issuer, status } = requirement, key = `${template}|${holder_type}`;
    if (!found.has(key)) found.set(key, { requirement_type: template, holder_type, issuers: [...issuer], text: requirementText(requirement), noted: status === "attested" ? "yes" : status === "expired" ? "expired" : "no" });
  }
  return [...found.values()];
}

// ------------------------------------------------------------------------------------------------- the ruleset's words

/** The parts of the active ruleset's content that are shown. The service has already checked the content itself. */
const wordsSchema = z.looseObject({
  rules: z.array(z.looseObject({ id: z.string(), area: z.string(), outcome: z.string(), summary: z.string(), url: z.string() })),
  sources: z.array(z.looseObject({ id: z.string(), url: z.string() })),
  coverage_inventory: z.looseObject({ areas: z.array(z.looseObject({ id: z.string(), sources: z.array(z.string()) })) }),
  questions: z.array(z.looseObject({ id: z.string(), text: z.string(), answer: z.looseObject({ options: z.array(z.looseObject({ value: z.string(), label: z.string() })) }) })),
  evidence_requirements: z.array(z.looseObject({
    id: z.string(),
    questions: z.array(z.string()).min(1),
    outcomes: z.array(z.looseObject({ area: z.union([z.string(), z.array(z.string())]), when: z.record(z.string(), z.array(z.string().nullable())) })),
  })),
  restricted_list: z.looseObject({ requirement: z.string(), limit_questions: z.looseObject({ age: z.string(), countries: z.string() }) }).optional(),
});
export type RulesetWords = z.infer<typeof wordsSchema>;
export const rulesetWords = (content: unknown): RulesetWords => wordsSchema.parse(content);

type Requirement = RulesetWords["evidence_requirements"][number];
const areasOf = ({ area }: Requirement["outcomes"][number]) => (typeof area === "string" ? [area] : area);

const areaLink = (words: RulesetWords, area: string): MetaRuleLink | null => {
  const source = words.coverage_inventory.areas.find((a) => a.id === area)?.sources[0];
  const url = words.sources.find((s) => s.id === source)?.url;
  return url ? { subject: subjectOf(area), text: null, url } : null;
};
const areaLinks = (words: RulesetWords, areas: Iterable<string>) => [...new Set(areas)].map((area) => areaLink(words, area)).filter((link) => link !== null);
/** Meta's page for each rule of this outcome that the assessment applied. Only a ban also says what the rule covers. */
function ruleLinks(words: RulesetWords, ruleIds: Iterable<string>, outcome: "prohibited" | "restricted" | "unresolved"): MetaRuleLink[] {
  const ids = new Set(ruleIds);
  const links = words.rules.filter((r) => ids.has(r.id) && r.outcome === outcome).map((r) => ({ subject: subjectOf(r.area), text: outcome === "prohibited" ? r.summary : null, url: r.url }));
  return links.filter((link, i) => links.findIndex((other) => other.url === link.url && other.text === link.text && other.subject === link.subject) === i);
}

// --------------------------------------------------------------------------------------------------------- questions

const LOST: Readonly<Record<string, string>> = Object.freeze({
  fingerprint_mismatch: "Your earlier answer no longer counts, because the product has changed. Please answer again.",
  question_version_retired: "Your earlier answer no longer counts, because the question has changed. Please answer again.",
  expired: "Your earlier answer is too old to count. Please answer again.",
});
function noteOf(answer: CurrentAnswer | null): string | null {
  if (!answer) return null;
  if (answer.status === "revoked") return "You withdrew your earlier answer.";
  if (!answer.valid) return LOST[answer.reason ?? ""] ?? "Your earlier answer no longer counts. Please answer again.";
  return answer.values.includes("unsure") ? "You said you weren't sure. We need a definite answer before we can write this brief." : null;
}
const settled = (answer: CurrentAnswer | null) => !!answer && answer.status === "active" && answer.valid && !answer.values.includes("unsure");

/** When a follow-up question matters: only after the answers to its requirement's first question that lead to it. Null: always. */
function askWhen(questionId: string, requirements: readonly Requirement[]): MetaQuestion["ask_when"] {
  const values = new Set<string>();
  let first: string | null = null;
  for (const requirement of requirements.filter((r) => r.questions.includes(questionId))) {
    const primary = requirement.questions[0];
    if (primary === questionId || (first !== null && first !== primary)) return null;
    first = primary;
    for (const { when } of requirement.outcomes.filter((o) => questionId in o.when)) {
      if (!when[primary]) return null;
      for (const value of when[primary]) if (value !== null) values.add(value);
    }
  }
  return first && values.size > 0 ? { question_id: first, values: [...values] } : null;
}

const AGE_LIMITS = new Set(["min_age"]), COUNTRY_LIMITS = new Set(["excluded_countries", "allowed_countries_only"]);
/** What a question is about, when the question alone does not say: the limit to confirm, or the word that made us ask. */
function contextOf(words: RulesetWords, questionId: string, assessment: PolicyAssessment): { note: string | null; areas: string[] } {
  const limits = words.restricted_list?.limit_questions;
  const types = questionId === limits?.age ? AGE_LIMITS : questionId === limits?.countries ? COUNTRY_LIMITS : null;
  if (!types) return { note: null, areas: [] };
  const about = assessment.constraints.filter((c) => types.has(c.constraint.type));
  return { note: conditionLines(about).join(" "), areas: about.map((c) => c.area) };
}

function questionsOf(words: RulesetWords, asked: OwnerQuestions, assessment: PolicyAssessment): MetaQuestion[] {
  const unresolved = unresolvedAreas(assessment.areas).map(([area]) => area);
  const ids = new Set(asked.questions.map((q) => q.question_id));
  const requirements = words.evidence_requirements.filter((r) => (asked.requirements ? asked.requirements.includes(r.id) : r.questions.every((q) => ids.has(q))));
  const why = (questionId: string) => {
    const areas = requirements.filter((r) => r.questions.includes(questionId)).flatMap((r) => r.outcomes.filter((o) => questionId in o.when).flatMap(areasOf));
    const open = areas.filter((area) => unresolved.includes(area));
    return areaLinks(words, open.length > 0 ? open : areas); // a follow-up may be about an area that only the first answer opens
  };
  const questions = asked.questions.map((q): MetaQuestion => {
    const about = contextOf(words, q.question_id, assessment), counts = q.answer?.status === "active" && q.answer.valid;
    // The general question is about every subject: naming them all would explain nothing.
    const general = words.restricted_list && requirements.some((r) => r.id === words.restricted_list!.requirement && r.questions[0] === q.question_id);
    return {
      question_id: q.question_id, question_version: q.question_version, text: q.text, kind: q.kind === "multi_select" ? "multi_select" : "single_select", options: q.options,
      why: general ? [] : about.areas.length > 0 ? areaLinks(words, about.areas) : why(q.question_id),
      ask_when: askWhen(q.question_id, requirements),
      note: noteOf(q.answer) ?? about.note, current: counts ? q.answer!.values : [],
      earlier: q.answer?.status === "active" && !counts ? q.answer.values.filter((value) => q.options.some((option) => option.value === value)) : [],
      fact_fingerprint: q.fact_fingerprint,
    };
  });
  // A follow-up comes after the question it depends on.
  return [...questions.filter((q) => !q.ask_when), ...questions.filter((q) => q.ask_when)];
}

function answersOf(words: RulesetWords, asked: OwnerQuestions | null): MetaAnswer[] {
  if (!asked) return [];
  const recorded = [...asked.questions.flatMap((q) => (q.answer ? [{ ...q.answer, question_id: q.question_id }] : [])), ...asked.other_answers];
  return recorded.filter((a) => a.status === "active").map((a) => {
    const question = words.questions.find((q) => q.id === a.question_id);
    return {
      question_id: a.question_id, text: question?.text ?? "A question that is no longer asked",
      labels: a.values.map((value) => question?.answer.options.find((o) => o.value === value)?.label ?? value), answered_at: a.answered_at, counts: a.valid,
    };
  });
}

// -------------------------------------------------------------------------------------------------------- conditions

const list = (names: readonly string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const WITH_ARTICLE = /^(United|Netherlands|Philippines|Bahamas|Gambia|Maldives|Czech Republic|Dominican Republic|Central African Republic)|Islands$/;
/** A country's name in a sentence: "the United Kingdom", "Norway". */
const placeName = (code: string) => { const name = countryName(code); return WITH_ARTICLE.test(name) ? `the ${name}` : name; };
const countryList = (codes: Iterable<string>) => list([...new Set(codes)].sort((a, b) => countryName(a).localeCompare(countryName(b))).map(placeName));

/** The ages, countries and checked wording rules, as sentences. */
export function conditionLines(constraints: readonly PolicyConstraint[]): string[] {
  const lines: string[] = [];
  const everywhere = Math.max(0, ...constraints.filter((c) => c.constraint.type === "min_age" && c.constraint.scope === "global").map((c) => Number(c.constraint.age)));
  if (everywhere > 0) lines.push(`Show the ad only to people aged ${everywhere} or over.`);
  const higher = new Map<number, string[]>();
  for (const { constraint } of constraints) {
    if (constraint.type !== "min_age" || constraint.scope !== "country" || Number(constraint.age) <= everywhere) continue;
    higher.set(Number(constraint.age), [...(higher.get(Number(constraint.age)) ?? []), String(constraint.country)]);
  }
  for (const [age, countries] of [...higher].sort(([a], [b]) => a - b)) lines.push(`${age} or over in ${countryList(countries)}.`);
  const allowed = constraints.filter((c) => c.constraint.type === "allowed_countries_only").map((c) => countriesOf(c) ?? []);
  const excluded = new Set(constraints.filter((c) => c.constraint.type === "excluded_countries").flatMap((c) => countriesOf(c) ?? []));
  if (allowed.length > 0) lines.push(`Show the ad only in ${countryList(allowed[0].filter((c) => !excluded.has(c) && allowed.every((other) => other.includes(c))))}.`);
  else if (excluded.size > 0) lines.push(`Don't show the ad in ${countryList(excluded)}.`);
  for (const rule of textRulesOf(constraints)) if (CODE_CHECKED_RULES[rule]) lines.push(CODE_CHECKED_RULES[rule]);
  return lines;
}

/** What the merchant has to look at: Meta's rules that turn on meaning or on the picture. */
export const uncheckedRules = (constraints: readonly PolicyConstraint[]): MetaEligibility["unchecked"] =>
  merchantRulesOf(constraints).map((rule) => ({ rule, text: MERCHANT_CHECKED_RULES[rule] ?? "A rule of Meta's that we can't check." }));

export const pictureLines = (warnings: readonly string[]): string[] =>
  warnings.filter((id) => !MERCHANT_CHECKED_PICTURES.has(id)).map((id) => PICTURE_RULES[id] ?? "Check Meta's rules for pictures of this kind of product.");

// ---------------------------------------------------------------------------------------------------------- outcomes

const EMPTY = { detail: null, rules: [], required: [], permissions: [], conditions: [], unchecked: [], pictures: [], questions: [], category_name: null, answers: [], evidence_package_sha256: null } satisfies Partial<MetaEligibility>;
type Told = Partial<MetaEligibility> & Pick<MetaEligibility, "outcome" | "title" | "message" | "next">;
const tell = (told: Told): MetaEligibility => ({ ...EMPTY, ...told });

/** The check itself could not be made: nothing is said about the product. */
export function channelOutcome(kind: Extract<MetaOutcome, "rules_expired" | "unavailable">): MetaEligibility {
  return kind === "rules_expired"
    ? tell({
      outcome: "rules_expired", title: "We need to review Meta's rules first",
      message: `Our last review of Meta's rules is out of date, so we can't check any product until we finish a new one. This is on our side.`,
      next: "There is nothing for you to fix. Please try again later.",
    })
    : tell({
      outcome: "unavailable", title: "We can't check Meta's rules right now", message: `The check didn't finish. This is on our side.`,
      next: "Please try again in a few minutes.",
    });
}

export interface AssessedProduct {
  decision: "allow" | "allow_with_constraints" | "withhold";
  primary_reason: string;
  assessment: PolicyAssessment;
  evidence_package_sha256: string | null;
}

const unresolvedAreas = (areas: Readonly<Record<string, AreaAssessment>>) => Object.entries(areas).filter(([, area]) => area.outcome === "unresolved");

/** Nothing the merchant could answer settles it, or the answers given leave it open. */
function unclear(product: AssessedProduct, words: RulesetWords, base: Partial<MetaEligibility>, answered: boolean): MetaEligibility {
  const { reasons, areas } = product.assessment;
  const open = unresolvedAreas(areas);
  if (reasons.includes("bundle_contents_unverifiable")) {
    return tell({ ...base, outcome: "unclear", title: "We can't check this bundle",
      message: `Meta's rules apply to everything in a bundle, and we can't see what is inside this one.`, next: "Choose one of the products inside it and write a brief for that." });
  }
  if (reasons.includes("combined_listing_composition_unverifiable")) {
    return tell({ ...base, outcome: "unclear", title: "We can't check this combined listing",
      message: `This listing groups several products, and Meta's rules apply to each one.`, next: "Choose one of the products in it and write a brief for that." });
  }
  const subjects = list(open.map(([area]) => subjectOf(area)));
  const rules = ruleLinks(words, open.flatMap(([, area]) => area.rules), "unresolved");
  const shown = rules.length > 0 ? rules : areaLinks(words, open.map(([area]) => area));
  const found = [...new Set(open.filter(([, area]) => area.evidence === "contradictory").flatMap(([, area]) => area.signals))];
  if (found.length > 0) {
    const says = `The listing says ${list(found.map((word) => `“${word}”`))}, which points to Meta's rules on ${subjects}`;
    return answered
      ? tell({ ...base, outcome: "unclear", detail: "word_in_listing", rules: shown, title: "Your answer and the listing don't match",
        message: `${says}, but your answer says otherwise. ${NOT_PROHIBITED}`,
        next: "If the listing is misleading, change it in Shopify and check again. If your answer was wrong, correct it below." })
      : tell({ ...base, outcome: "unclear", detail: "word_in_listing", rules: shown, title: "A word in the listing needs a look", message: `${says}. ${NOT_PROHIBITED}`,
        next: "If the word is misleading, change the listing in Shopify and check again. If it is right, we can't write a Meta brief for this product." });
  }
  return tell({ ...base, outcome: "unclear", rules: shown, title: "Meta's rule isn't clear for this product",
    message: `Meta has rules on ${subjects}, but they don't say whether they cover a product like this one, so we can't write a Meta brief for it. ${NOT_PROHIBITED}`,
    next: answered ? "If one of your answers below was wrong, correct it. Otherwise, choose another product." : "There is no question that would settle this. Choose another product." });
}

/**
 * The outcome of a recorded assessment. `questions` is what the owner can answer now (policy/owner.ts), null when it was
 * not needed. `targetCountry` is the shop's home market.
 */
export function assessedOutcome(product: AssessedProduct, words: RulesetWords, questions: OwnerQuestions | null, targetCountry: string | null): MetaEligibility {
  const { assessment, decision, primary_reason } = product;
  const answers = answersOf(words, questions);
  const base = { answers, evidence_package_sha256: questions?.evidence_package_sha256 ?? product.evidence_package_sha256 };
  const applied = Object.values(assessment.areas).flatMap((area) => area.rules);
  const pictures = pictureLines(assessment.creative_warnings);

  const named = questions?.category_name;
  const category_name = named ? { question_id: named.question_id, question_version: named.question_version, text: named.text, fact_fingerprint: named.fact_fingerprint, current: named.answer?.status === "active" ? named.answer.values[0] ?? null : null } : null;

  if (decision === "allow") {
    return tell({ ...base, category_name, pictures, outcome: "allowed", title: "We found no Meta rule against this product", message: `None of the Meta rules we check stops this product. ${NOT_APPROVAL}`, next: null });
  }
  if (decision === "allow_with_constraints") {
    const rules = ruleLinks(words, assessment.constraint_rules, "restricted");
    const support = limitsSupport(assessment, targetCountry);
    const conditions = conditionLines(assessment.constraints);
    if (!support.ok) return marketOutcome(support.reason, assessment.constraints, targetCountry, { ...base, rules });
    return tell({ ...base, category_name, rules, conditions, pictures, unchecked: uncheckedRules(assessment.constraints), outcome: "allowed_with_limits",
      title: "Meta's rules set conditions for this product", message: `Your ad has to keep to the conditions below. ${NOT_APPROVAL}`, next: null });
  }
  if (primary_reason === "prohibited") {
    return tell({ ...base, rules: ruleLinks(words, applied, "prohibited"), outcome: "prohibited", title: "Meta doesn't allow ads for this product",
      message: `This product falls under a Meta rule that bans it from ads.`,
      next: answers.length > 0 ? "Choose another product. If one of your answers below was wrong, withdraw it and answer again." : "Choose another product. If the product's category in Shopify is wrong, correct it and check again." });
  }
  if (primary_reason === "not_covered") {
    if (assessment.category === "uncategorised") {
      return tell({ ...base, outcome: "missing_category", title: "This product has no category in Shopify",
        message: `Meta's rules depend on the kind of product, and Shopify doesn't say what kind this is.`, next: "Set this product's category in Shopify, come back here and check again." });
    }
    return tell({ ...base, outcome: "category_not_covered", title: "We haven't checked this category against Meta's rules",
      message: `We can't say yet whether Meta allows ads for products in this category. ${NOT_PROHIBITED}`,
      next: "If the category is wrong, correct it in Shopify and check again. Otherwise, choose another product." });
  }
  if (primary_reason === "requirement_outstanding") {
    return tell({ ...base, rules: ruleLinks(words, assessment.requirements.map((r) => r.rule), "restricted"),
      required: [...new Set(assessment.requirements.map(requirementText))], permissions: permissionsOf(assessment.requirements), outcome: "needs_permission", title: "Meta asks for more before this product can be advertised",
      message: `Meta allows ads for this kind of product only with what is listed below. We can't confirm it yet, so we can't write this brief. ${NOT_PROHIBITED}`,
      next: "Read Meta's rule to see how to apply. For now, choose another product." });
  }
  const asked = questions ? questionsOf(words, questions, assessment) : [];
  if (words.restricted_list && asked.length > 0) return listedQuestionnaire(assessment, words, asked, base);
  const open = (questions?.questions ?? []).filter((q) => !settled(q.answer)).map((q) => q.question_id);
  const chosen = Object.fromEntries(asked.map((q) => [q.question_id, q.current]));
  // A follow-up that the first answer makes irrelevant is not waiting for anything.
  const waiting = asked.some((q) => open.includes(q.question_id) && (!q.ask_when || (chosen[q.ask_when.question_id] ?? []).some((v) => q.ask_when!.values.includes(v))));
  if (!waiting) return unclear(product, words, { ...base, questions: asked }, answers.length > 0);
  return tell({ ...base, questions: asked, outcome: "needs_answer", title: "We need to know more about this product",
    message: `Meta may have a rule for this product. Your answer decides whether we can write the brief.`,
    next: "Answer below." });
}

/** Why the merchant is asked, under a restricted list (ruleset v4): what is missing, and that an answer settles it. */
function listedQuestionnaire(assessment: PolicyAssessment, words: RulesetWords, questions: MetaQuestion[], base: Partial<MetaEligibility>): MetaEligibility {
  const { reasons, areas, category } = assessment;
  const ask = (title: string, message: string, more: Partial<MetaEligibility> = {}) => tell({ ...base, questions, outcome: "needs_answer", title, message, next: "Answer below.", ...more });
  if (questions.some((q) => q.current.includes("unsure"))) {
    return ask("On hold until you’ve checked", "You weren’t sure about one answer. Look up the product’s details or its category in Shopify, then come back and finish here. Your other answers are saved.",
      { detail: "on_hold", next: "Come back when you know. You’ll go on where you stopped." });
  }
  const limits = reasons.filter((reason) => /^audience_(age|countries)_(unconfirmed|declined)$/.test(reason));
  if (limits.length > 0) {
    const conditions = conditionLines(assessment.constraints);
    if (limits.some((reason) => reason.endsWith("_declined"))) {
      return tell({ ...base, questions, conditions, outcome: "market_not_allowed", detail: "limits_declined", title: "Meta’s limits don’t fit your plans",
        message: "Meta allows this product only within the limits below, and you said you can’t keep to them.", next: "Change your answer if you can keep to them after all. Otherwise, choose another product." });
    }
    return ask("Can you keep to Meta’s limits?", "Meta allows this product, but not for everyone. Confirm the limits and you can go on.");
  }
  const settled = !questions.some((q) => q.question_id === words.evidence_requirements.find((r) => r.id === words.restricted_list?.requirement)?.questions[0]);
  if (settled) return ask("We need to know more about this product", "Meta may have a rule for this product. Your answer decides whether we can write the brief.");
  const found = [...new Set(unresolvedAreas(areas).filter(([, area]) => area.evidence === "contradictory").flatMap(([, area]) => area.signals))];
  if (category === "uncategorised") return ask("What kind of product is this?", "Shopify has no category for it. Meta bans or limits a few kinds of product, so tell us if it’s one of them.");
  if (reasons.some((reason) => reason.endsWith("_unverifiable"))) return ask("What’s in this set?", "Meta’s rules apply to everything in it, and we can’t see what that is. Tell us if any of it is one of these kinds.");
  if (found.length > 0) return ask("A word in the listing needs a look", `The listing says ${list(found.map((word) => `“${word}”`))}. That may mean nothing, so tell us if the product is one of these kinds.`);
  return ask("Is it one of these?", "Its category in Shopify doesn’t settle whether one of Meta’s rules applies. Your answer does.");
}

/** Why the gate held a product back, in one sentence: what a request that skipped the check is told (gate.ts). The check itself says more. */
export function withheldWords(primaryReason: string, category: PolicyAssessment["category"]): string {
  const why = primaryReason === "prohibited" ? "Meta doesn't allow ads for this product."
    : primaryReason === "requirement_outstanding" ? "Meta asks for a permission or a certificate before this product can be advertised."
      : primaryReason === "not_covered" ? (category === "uncategorised" ? "This product has no category in Shopify, so we can't check it against Meta's rules. Set its category and try again." : "We haven't compared this product's category with Meta's rules yet.")
        : "We need to know more about this product before we can check it against Meta's rules.";
  return `${why} Nothing was written. No credit was charged.`;
}

function marketOutcome(reason: string, constraints: readonly PolicyConstraint[], targetCountry: string | null, base: Partial<MetaEligibility>): MetaEligibility {
  const target = targetCountry?.trim().toUpperCase() || null;
  if (reason === "target_market_excluded" && target) {
    // Some exclusions are a limit of ours, not Meta's; the ruleset says which in the constraint's note.
    const excluding = constraints.find((c) => c.constraint.type === "excluded_countries" && countriesOf(c)?.includes(target));
    const note = excluding?.constraint.reason === "subnational_rules_not_representable" ? "Meta's rules there differ from state to state, and we can only target whole countries." : null;
    return tell({ ...base, conditions: conditionLines(constraints), outcome: "market_not_allowed", title: `We can't write this brief for ${placeName(target)}`,
      message: `${note ?? `Meta doesn't allow ads for this product in ${placeName(target)}, your store's country.`}`, next: "Choose another product." });
  }
  if (reason === "permitted_geography_unknown") {
    return tell({ ...base, conditions: conditionLines(constraints), outcome: "market_not_allowed", detail: "country_unknown", title: "We don't know your store's country",
      message: `Meta doesn't allow ads for this product in some countries, and we couldn't read which one your store is in.`, next: "Check your store's address in Shopify, then check again." });
  }
  return tell({ ...base, outcome: "market_not_allowed", detail: "conditions_unsupported", title: "We can't keep to Meta's conditions for this product",
    message: `Meta allows this product only with conditions that we can't apply yet. ${NOT_PROHIBITED}`, next: "Choose another product." });
}
