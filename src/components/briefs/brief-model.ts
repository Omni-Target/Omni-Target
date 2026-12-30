import type { SavedLine } from "@/lib/line-edit";
import type { AiInsights, GeneratedCopy, StoreInsights } from "@/components/campaigns/types";
import { type BriefAssessment, budgetHeld, countryName, locationScopeText, parseBriefAssessment } from "@/lib/brief-assessment";
import { type BriefEconomics, parseBriefEconomics } from "@/lib/brief-economics";
import { omissionLines } from "@/lib/brief-omissions";
import type { BriefPDFParams } from "@/lib/brief-pdf-types";
import { computeBudgetPlan, normalizeTestDuration, savedMaxTestBudget } from "@/lib/budget-plan";
import { buildBriefPdfPayload } from "@/lib/campaigns/brief";
import type { SavedAnswer } from "@/lib/campaigns/generation-client";
import { confirmationLines, merchantChecks } from "@/lib/meta-confirmation";
import { type FullBrief, fullBriefOf, savedPolicy } from "@/lib/full-brief";
import { savedOfferValidUntil } from "@/lib/offer-validity";
import { photoReview, type PhotoReview, type SavedAd, savedBrief, type SavedPhotoDecision } from "@/lib/photo-review";

/**
 * A saved brief as the studio, its own page and the full brief show it (Phase 7): the same reading for one that was written a moment ago
 * and one that comes from the database. Nothing is filled in: what a brief does not hold is null, and each page says so. Pure.
 */
type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields => (value && typeof value === "object" && !Array.isArray(value) ? value as Fields : {});
const word = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);
const count = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

export interface CampaignRow {
  id: string; brand_name: string | null; product_name: string | null; campaign_goal: string | null; headline: string | null; primary_text: string | null;
  description: string | null; cta: string | null; copywriter_note: string | null; brief_data: unknown; media_url?: string | null; product_price?: string | number | null;
  tone_preference?: string | null; status?: string | null; created_at?: string | null; updated_at?: string | null;
}
export interface VersionRow {
  id: string; attempt_number: number; headline: string | null; primary_text: string | null; description: string | null; cta: string | null; copywriter_note: string | null;
  is_selected: boolean; brief_data?: unknown; policy_acknowledgement?: unknown; created_at?: string | null;
}

export interface Version {
  /** Null for a brief from before versions were kept: it can be read, and not changed. */
  id: string | null;
  number: number;
  ad: SavedAd;
  cta: string;
  tone: string | null;
  data: Fields;
  /** The merchant confirmed the points of Meta's rules that no computer checked. */
  confirmed: boolean;
}
export interface Brief {
  id: string;
  /** The Shopify ID. Null for a brief that is not tied to a product. */
  productId: string | null;
  productName: string;
  brand: string;
  goal: string;
  picture: string | null;
  finished: boolean;
  /** When it was made, and when it last changed. */
  made: string | null;
  changed: string | null;
  versions: Version[];
  /** The version the merchant finished with, or the newest. */
  chosen: number;
}

/** Every version after the first is free, and there can be three of them. */
export const MOST_VERSIONS = 4;
export const versionsLeft = (brief: Pick<Brief, "versions">) => Math.max(0, MOST_VERSIONS - brief.versions.length);

const toneIn = (data: Fields) => word(fields(data.brandVoice).tone);
const productIdIn = (data: Fields) => (data.productShopifyId === undefined || data.productShopifyId === null ? null : String(data.productShopifyId));

function versionFromRow(campaign: CampaignRow, row: VersionRow | null): Version {
  const { ad, data } = savedBrief(campaign, row);
  return {
    id: row?.id ?? null, number: row?.attempt_number ?? 1, ad, cta: word(data.selectedCta) ?? row?.cta ?? campaign.cta ?? "", tone: toneIn(data) ?? word(campaign.tone_preference),
    data, confirmed: Boolean(row?.policy_acknowledgement),
  };
}

export function briefFromRows(campaign: CampaignRow, rows: readonly VersionRow[]): Brief {
  const versions = rows.length ? rows.map((row) => versionFromRow(campaign, row)) : [versionFromRow(campaign, null)];
  const selected = rows.findIndex((row) => row.is_selected), data = versions[Math.max(0, selected)].data;
  return {
    id: campaign.id, productId: versions.map((version) => productIdIn(version.data)).find((id) => id !== null) ?? null,
    productName: word(data.productName) ?? campaign.product_name ?? "", brand: word(data.brandName) ?? campaign.brand_name ?? "", goal: word(data.goal) ?? campaign.campaign_goal ?? "",
    picture: word(campaign.media_url), finished: campaign.status === "complete" || ["active", "paused", "stopped"].includes(campaign.status ?? ""), made: campaign.created_at ?? null, changed: campaign.updated_at ?? null,
    versions, chosen: selected >= 0 ? selected : versions.length - 1,
  };
}

/** The version a finished generation answers with (`p_response` of the commit, which its receipt keeps too). */
export function versionFromAnswer(answer: SavedAnswer, number: number): Version {
  const data = fields(answer.briefData), text = (value: unknown) => (typeof value === "string" ? value : "");
  const { ad } = savedBrief({ brief_data: {} }, { headline: text(answer.headline), primary_text: text(answer.primaryText), description: text(answer.description), copywriter_note: word(answer.copywriterNote), brief_data: { ...data, creative_hooks: answer.creative_hooks ?? fields(data.aiInsights).creative_hooks } });
  return { id: answer.versionId, number, ad, cta: text(answer.cta), tone: toneIn(data), data, confirmed: false };
}

export function briefFromAnswer(answer: SavedAnswer, asked: { brand: string; picture: string | null }): Brief {
  const version = versionFromAnswer(answer, 1), { data } = version;
  return {
    id: answer.campaignId, productId: productIdIn(data), productName: word(data.productName) ?? "", brand: word(data.brandName) ?? asked.brand, goal: word(data.goal) ?? "", picture: asked.picture,
    finished: false, made: word(data.generatedAt), changed: word(data.generatedAt), versions: [version], chosen: 0,
  };
}

/** The version after the merchant's answer about the photo, as the server saved it. */
export const withDecision = (version: Version, { copy, creative_hooks, photo_review }: SavedPhotoDecision): Version =>
  ({ ...version, ad: { ...version.ad, ...copy, hooks: [...creative_hooks] }, data: { ...version.data, photo_review } });

/** The version after the merchant changed one of its lines, as the server saved it. */
export const withLine = (version: Version, { copy, creative_hooks, line_edits }: SavedLine): Version =>
  ({ ...version, ad: { ...version.ad, ...copy, hooks: [...creative_hooks] }, data: { ...version.data, line_edits } });

// ── What a version says ──────────────────────────────────────────────────────────────────────────────────────────────

export const photoOf = (version: Version): PhotoReview => photoReview({ ad: version.ad, data: version.data });
export const conditionsOf = (version: Version): string[] => merchantChecks(version.data);
export const economicsOf = (version: Version): BriefEconomics | null => parseBriefEconomics(version.data.economics);
export const assessmentOf = (version: Version): BriefAssessment | null => parseBriefAssessment(version.data.assessment);
export const leftOutOf = (version: Version, productName: string): string[] => omissionLines(version.data, productName, version.ad.hooks);
const insightsOf = (version: Version) => (version.data.aiInsights ? { ...fields(version.data.aiInsights), creative_hooks: [...version.ad.hooks] } as AiInsights : null);

/** The buttons this product qualified for when the version was written. A brief from before that keeps the one it has. */
export function buttonsOf(version: Version): string[] {
  const allowed = fields(version.data.creativeRules).eligibleCtas;
  const buttons = Array.isArray(allowed) ? allowed.filter((one): one is string => typeof one === "string" && one !== "") : [];
  return buttons.length ? [...new Set([version.cta, ...buttons].filter(Boolean))] : [version.cta].filter(Boolean);
}

/** `most`: the merchant's own limit for the test. `daily` and `total`: what may be spent, or null when no amount is given. */
export interface TestPlan { days: 7 | 14 | 30; most: number | null; daily: number | null; total: number | null; currency: string | null }
export function testOf(version: Version): TestPlan {
  const economics = economicsOf(version), days = normalizeTestDuration(version.data.selectedDuration), store = fields(fields(version.data.storeInsights).store), currency = economics?.currency ?? word(store.currency);
  if (!economics) {
    const plan = computeBudgetPlan({ currency, maxTotalBudget: savedMaxTestBudget(version.data), durationDays: days });
    return { days, most: plan.max_total_budget, daily: plan.daily_cap, total: plan.max_total_budget, currency };
  }
  const { budget, recommendation } = economics, plan = recommendation?.plan ?? null, held = budgetHeld(assessmentOf(version));
  const given = plan ? { daily: plan.daily, total: plan.total } : budget?.status === "recommended" ? { daily: budget.daily_budget, total: budget.test_budget } : { daily: null, total: null };
  return { days, most: budget?.ceilings.merchant ?? (plan?.limited_by === "test_limit" ? plan.total : null), ...(held ? { daily: null, total: null } : given), currency };
}

/** What the merchant chooses about a saved version. Its text is the server's and does not change here. */
export interface Choice { cta?: string; days?: TestPlan["days"]; most?: number | null }
/** The version with a choice in it, and with the figures the server worked out for it. */
export function withChoice(version: Version, { cta, days, most }: Choice, worked: { economics?: unknown; assessment?: unknown } = {}): Version {
  const data = { ...version.data, ...(cta === undefined ? {} : { selectedCta: cta }), ...(days === undefined ? {} : { selectedDuration: days }), ...(most === undefined ? {} : { maxTestBudget: most, budget_plan: undefined }) };
  return { ...version, cta: cta ?? version.cta, data: { ...data, ...(worked.economics ? { economics: worked.economics } : {}), ...(worked.assessment ? { assessment: worked.assessment } : {}) } };
}

/** Who the ad is for. Each part is null when the brief does not hold it, with the reason where there is one. */
export interface Audience {
  age: string | null;
  gender: string | null;
  ageWhy: string | null;
  places: { names: string; detail: string | null } | null;
  noPlaces: string;
  interests: string[];
  noInterests: string;
}
const GENDERS: Readonly<Record<string, string>> = { all: "all genders", women: "women", men: "men", female: "women", male: "men" };
/** Only these say that nothing fitting was found, or that it was not looked up. Any other reason is ours. */
const NO_INTERESTS: Readonly<Record<string, string>> = { none_relevant: "Meta has none that fit", not_researched: "We haven’t looked them up", stale: "Our list is out of date", unavailable: "We couldn’t reach Meta’s list" };

export function audienceOf(version: Version): Audience {
  const insights = fields(version.data.aiInsights), guidance = fields(fields(version.data.advantage_plus_guidance ?? insights.advantage_plus_guidance).seed_audience_suggestions), targeting = fields(insights.targeting);
  const from = count(guidance.age_min) ?? count(targeting.age_min), to = count(guidance.age_max) ?? count(targeting.age_max), gender = word(guidance.gender) ?? word(targeting.gender);
  const assessment = assessmentOf(version), given = assessment?.guidance?.given ? assessment.guidance : null, area = given?.geography, scope = assessment?.location_scope;
  const country = area?.target_country ?? assessment?.market?.target_country ?? null, spots = area ? (area.cities.length ? area.cities : area.regions) : [];
  const found = given?.interests;
  return {
    age: from !== null && to !== null ? (to >= 65 ? `${from} and over` : `${from} to ${to}`) : null, gender: gender ? GENDERS[gender.toLowerCase()] ?? null : null,
    ageWhy: word(guidance.demographic_justification) ?? word(targeting.age_reasoning),
    places: country || scope ? {
      names: scope?.mode === "allowed_only" ? scope.countries.map(countryName).join(", ") : country ? countryName(country) : "Not known",
      detail: spots.length ? `Most orders come from ${listed(spots.slice(0, 3).map((spot) => spot.name))}` : scope && scope.mode !== "allowed_only" ? locationScopeText(scope) : null,
    } : null,
    noPlaces: assessment ? "Too few orders to tell" : "This brief doesn’t say", interests: found?.interests.map((one) => one.display_name) ?? [],
    noInterests: found && !found.interests.length ? NO_INTERESTS[found.status] ?? "Not available" : assessment ? "We couldn’t work them out" : "This brief doesn’t say",
  };
}
export const listed = (words: readonly string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0] ?? "");

/** The merchant's own domain, as the ad shows it. Null when it is not known: an ad never gets an invented address. */
export function domainOf(brief: Brief, version: Version, shop?: string | null): string | null {
  const domain = shop ?? word(fields(fields(version.data.storeInsights).store).domain);
  return domain ? domain.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "") : null;
}

/** The lines of the main text, one under the other as the ad shows them. */
export const linesOf = (text: string): string[] => text.split(/\n+/).map((line) => line.trim()).filter(Boolean);

// ── Where it is ──────────────────────────────────────────────────────────────────────────────────────────────────────

type At = { id: string; version?: Version };
const asking = ({ version }: At) => (version?.id ? `?version=${version.id}` : "");
/** A brief's own pages. The version goes along, so the page that opens shows the one the merchant was looking at. */
export const briefHref = (at: At) => `/campaigns/${at.id}${asking(at)}`;
export const studioHref = (at: At) => `/campaigns/${at.id}/studio${asking(at)}`;
export const fullHref = (at: At, part?: string) => `/campaigns/${at.id}/full${asking(at)}${part ? `#${part}` : ""}`;
/** The brief open at the version its address names; at the chosen one when it names none, or one this brief doesn't have. */
export function openAt(brief: Brief, versionId: unknown): Brief {
  const index = brief.versions.findIndex((version) => version.id !== null && version.id === versionId);
  return index < 0 ? brief : { ...brief, chosen: index };
}

// ── Taking it along ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Why this version may not be copied, printed or downloaded yet. The server refuses the PDF for the same reasons. */
export type Held = { why: "photo"; questions: number } | { why: "conditions"; points: number } | null;
export function heldBack(version: Version): Held {
  const questions = photoOf(version).open.length, points = conditionsOf(version).length;
  return questions ? { why: "photo", questions } : points && !version.confirmed ? { why: "conditions", points } : null;
}

export const adText = ({ ad, cta }: Version): string => [...linesOf(ad.primaryText).flatMap((line) => [line, ""]), `Headline: ${ad.headline}`, ...(ad.description ? [`Description: ${ad.description}`] : []), `Button: ${cta}`].join("\n");
export const openingText = (hook: SavedAd["hooks"][number]): string => [`Say first: ${hook.primary_text_hook}`, `Film: ${hook.visual_cue}`, `On the screen: ${hook.on_screen_text}`].join("\n");

const wholeOf = (brief: Brief, version: Version) => {
  const test = testOf(version), copy: GeneratedCopy = { headline: version.ad.headline, primaryText: version.ad.primaryText, description: version.ad.description, cta: version.cta, copywriterNote: version.ad.copywriterNote };
  return {
    generatedCopy: copy, selectedCta: version.cta, aiInsights: insightsOf(version), storeInsights: (version.data.storeInsights ?? null) as StoreInsights | null, goal: brief.goal,
    selectedStrategyIndex: count(version.data.selectedStrategyIndex) ?? 1, selectedIntlStrategyIndex: count(version.data.selectedIntlStrategyIndex) ?? 1, selectedDuration: test.days, selectedIntlDuration: normalizeTestDuration(version.data.selectedIntlDuration),
    gatewayInsight: (version.data.gatewayInsight ?? null) as BriefPDFParams["gatewayInsight"] | null, maxTestBudget: savedMaxTestBudget(version.data), economics: economicsOf(version), assessment: assessmentOf(version),
    offerValidUntil: savedOfferValidUntil(version.data), leftOut: leftOutOf(version, brief.productName), metaChecks: confirmationLines(conditionsOf(version), version.confirmed),
  };
};
export const briefPdf = (brief: Brief, version: Version): BriefPDFParams => ({ ...buildBriefPdfPayload({
  ...wholeOf(brief, version), generatedAt: word(version.data.generatedAt) ?? brief.made ?? undefined, brandName: brief.brand, productName: brief.productName, productPrice: count(version.data.productPrice) ?? undefined,
  isNewLaunch: version.data.isNewLaunch === true,
}), ageSuggested: audienceOf(version).age !== null, allowedButtons: buttonsOf(version), policy: savedPolicy(version.data) });

export const fullBrief = (brief: Brief, version: Version): FullBrief => fullBriefOf(briefPdf(brief, version));

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" }), YEAR = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });
export function dayOf(iso: string | null, now = new Date()): string | null {
  const date = iso ? new Date(iso) : null;
  return date && !Number.isNaN(date.getTime()) ? (date.getFullYear() === now.getFullYear() ? DAY : YEAR).format(date) : null;
}
