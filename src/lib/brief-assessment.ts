/**
 * A brief's product assessment (Phase 5, task 8): the recorded readiness, market serviceability, and the guidance the
 * intelligence rules give for products that may be advertised (where buyers are, which channels sell the product, the Meta
 * interests Meta confirmed), kept with the brief as a bounded snapshot, and the only wording any surface uses for it
 * (brief view, budget planner, PDF, plain text). Nothing here is computed: every statement was made by the versioned
 * rules (src/modules/intelligence) and recorded with its evidence. No location or interest comes from the AI.
 *
 * Client-safe: no server imports. Briefs saved before Phase 5 have no assessment and keep what they stored.
 */
import type { BriefVerdict } from "./brief-economics";
import type { BudgetPlanText } from "./budget-plan";
import { countryName } from "./country-name";

export const BRIEF_ASSESSMENT_VERSION = 1 as const;
export type AssessmentUnavailableReason = "shop_not_connected" | "product_not_identified" | "economics_unavailable" | "assessment_error";
/** What comes after the readiness: working out the guidance, and recording the assessment for audit. */
export type AssessmentStep = "guidance" | "recording";
export type ReadinessCheckStatus = "pass" | "attention" | "fail" | "unknown";

export interface BriefReadinessCheck { key: string; label: string; status: ReadinessCheckStatus; blocking: boolean; evidence: string; fix: string | null }
export interface BriefPlace { name: string; country: string; orders: number; share: number }
export interface BriefCrossBorder { country: string; orders: number; share: number; recommended: boolean; serviceability: "serviced" | "not_serviced" | "unknown" | null }
export interface BriefChannel { channel: string; label: string; orders: number; share: number; first_order_share: number; status: "supported" | "present" }
export interface BriefInterest {
  meta_id: string; name: string; display_name: string; topic: string | null; audience_lower: number; audience_upper: number | null;
  found_by: "search" | "suggestion"; seed_term: string; seed_source: string; api_version: string; verified_at: string;
}

/** Where advertising policy lets the product be advertised: everywhere but these countries, or in these only (OT-ONEOFF-01). */
export interface BriefLocationScope { mode: "all_except" | "allowed_only"; countries: string[] }

export type BriefLaunch = "blocked" | "unconfirmed";

export interface BriefAssessment {
  version: typeof BRIEF_ASSESSMENT_VERSION;
  status: "assessed" | "unavailable";
  unavailable_reason?: AssessmentUnavailableReason;
  /** Absent when the assessment could not be recorded. */
  assessment_id?: string;
  /** What failed after the verdict and the readiness were settled. Both stand: only these are missing. */
  failed_steps?: AssessmentStep[];
  product_id?: number;
  assessed_at?: string;
  economics_run_id?: string;
  verdict?: BriefVerdict;
  market?: { status: "serviced" | "not_serviced" | "unknown"; target_country: string | null; explanation: string } | null;
  readiness?: { status: "READY" | "NEEDS_ATTENTION" | "NOT_READY"; holds_budget: boolean; explanation: string; checks: BriefReadinessCheck[];
    /** The page an ad would lead to: shoppers cannot open it, or nobody confirmed that they can. The brief itself goes on. */
    launch?: BriefLaunch };
  guidance?: {
    given: boolean;
    reason: string | null;
    geography: {
      scope: "product" | "category" | "store" | "none"; scope_orders: number; window_days: number; target_country: string | null; explanation: string;
      regions: BriefPlace[]; cities: BriefPlace[]; cross_border: BriefCrossBorder[];
    } | null;
    channels: {
      status: "measured" | "unknown"; scope: "product" | "store" | "none"; orders: number; attributed: number; coverage: number; explanation: string;
      channels: BriefChannel[]; meta: { status: "supported" | "present" | "absent" | "unknown"; share: number | null };
    } | null;
    interests: {
      status: "verified" | "none_relevant" | "not_researched" | "stale" | "unavailable"; explanation: string; researched_at: string | null;
      token_kind: "merchant" | "app" | null; interests: BriefInterest[]; not_found: string[]; unchecked: string[];
    } | null;
  };
  /** Set when the brief's policy assessment limits its countries; the places above are already within it. */
  location_scope?: BriefLocationScope;
}

// ── Strict reading: anything malformed is dropped rather than rendered ────────────────────────────────────────────────

const VERDICTS: BriefVerdict[] = ["GO", "PILOT", "DO_NOT_LAUNCH", "INSUFFICIENT_DATA", "BLOCKED"];
const UNAVAILABLE: AssessmentUnavailableReason[] = ["shop_not_connected", "product_not_identified", "economics_unavailable", "assessment_error"];
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const arr = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const count = (v: unknown): number => Math.max(0, Math.round(num(v) ?? 0));
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
const optText = (v: unknown, max: number): string | null => (typeof v === "string" && v ? v.slice(0, max) : null);
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);
const country = (v: unknown): string | null => (typeof v === "string" && /^[A-Z]{2}$/.test(v) ? v : null);
const iso = (v: unknown): string | null => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v.slice(0, 40) : null);
const nonNull = <T>(v: T | null): v is T => v !== null;

const place = (v: unknown): BriefPlace | null => {
  const p = obj(v);
  return p && typeof p.name === "string" && p.name ? { name: text(p.name, 120), country: text(p.country, 2), orders: count(p.orders), share: num(p.share) ?? 0 } : null;
};

function parseGeography(v: unknown): NonNullable<BriefAssessment["guidance"]>["geography"] {
  const g = obj(v);
  if (!g) return null;
  return {
    scope: oneOf(g.scope, ["product", "category", "store", "none"] as const, "none"), scope_orders: count(g.scope_orders), window_days: count(g.window_days),
    target_country: country(g.target_country), explanation: text(g.explanation, 800),
    regions: arr(g.regions, 8).map(place).filter(nonNull), cities: arr(g.cities, 8).map(place).filter(nonNull),
    cross_border: arr(g.cross_border, 25).map((c) => {
      const x = obj(c);
      const code = country(x?.country);
      return x && code ? { country: code, orders: count(x.orders), share: num(x.share) ?? 0, recommended: x.recommended === true,
        serviceability: x.serviceability === null ? null : oneOf(x.serviceability, ["serviced", "not_serviced", "unknown"] as const, "unknown") } : null;
    }).filter(nonNull),
  };
}

function parseChannels(v: unknown): NonNullable<BriefAssessment["guidance"]>["channels"] {
  const c = obj(v);
  if (!c) return null;
  const meta = obj(c.meta);
  return {
    status: oneOf(c.status, ["measured", "unknown"] as const, "unknown"), scope: oneOf(c.scope, ["product", "store", "none"] as const, "none"),
    orders: count(c.orders), attributed: count(c.attributed), coverage: num(c.coverage) ?? 0, explanation: text(c.explanation, 800),
    channels: arr(c.channels, 12).map((x) => {
      const ch = obj(x);
      return ch && typeof ch.label === "string" ? { channel: text(ch.channel, 32), label: text(ch.label, 80), orders: count(ch.orders), share: num(ch.share) ?? 0,
        first_order_share: num(ch.first_order_share) ?? 0, status: oneOf(ch.status, ["supported", "present"] as const, "present") } : null;
    }).filter(nonNull),
    meta: { status: oneOf(meta?.status, ["supported", "present", "absent", "unknown"] as const, "unknown"), share: num(meta?.share) },
  };
}

function parseInterests(v: unknown): NonNullable<BriefAssessment["guidance"]>["interests"] {
  const i = obj(v);
  if (!i) return null;
  return {
    status: oneOf(i.status, ["verified", "none_relevant", "not_researched", "stale", "unavailable"] as const, "unavailable"),
    explanation: text(i.explanation, 1200), researched_at: iso(i.researched_at),
    token_kind: i.token_kind === "merchant" || i.token_kind === "app" ? i.token_kind : null,
    // An interest is shown only with Meta's ID, the API version and the time Meta confirmed it.
    interests: arr(i.interests, 12).map((x) => {
      const t = obj(x);
      const verified = iso(t?.verified_at);
      if (!t || typeof t.meta_id !== "string" || !/^[0-9]{1,24}$/.test(t.meta_id) || !verified || typeof t.api_version !== "string"
        || !/^v[0-9]{1,3}\.[0-9]{1,2}$/.test(t.api_version) || typeof t.name !== "string" || !t.name) return null;
      return { meta_id: t.meta_id, name: text(t.name, 200), display_name: text(t.display_name, 200) || text(t.name, 200), topic: optText(t.topic, 80),
        audience_lower: count(t.audience_lower), audience_upper: num(t.audience_upper), found_by: oneOf(t.found_by, ["search", "suggestion"] as const, "search"),
        seed_term: text(t.seed_term, 200), seed_source: text(t.seed_source, 32), api_version: t.api_version, verified_at: verified };
    }).filter(nonNull),
    not_found: arr(i.not_found, 20).map((x) => text(x, 120)).filter(Boolean),
    unchecked: arr(i.unchecked, 20).map((x) => text(x, 120)).filter(Boolean),
  };
}

function parseLocationScope(v: unknown): { location_scope?: BriefLocationScope } {
  const s = obj(v);
  if (!s || (s.mode !== "all_except" && s.mode !== "allowed_only")) return {};
  return { location_scope: { mode: s.mode, countries: arr(s.countries, 676).map(country).filter(nonNull) } };
}

/** Reads a stored snapshot strictly. */
export function parseBriefAssessment(value: unknown): BriefAssessment | null {
  const v = obj(value);
  if (!v || v.version !== BRIEF_ASSESSMENT_VERSION) return null;
  if (v.status === "unavailable") {
    return { version: 1, status: "unavailable", unavailable_reason: oneOf(v.unavailable_reason, UNAVAILABLE, "assessment_error"), ...parseLocationScope(v.location_scope) };
  }
  if (v.status !== "assessed" || !VERDICTS.includes(v.verdict as BriefVerdict)) return null;
  const r = obj(v.readiness);
  const status = oneOf(r?.status, ["READY", "NEEDS_ATTENTION", "NOT_READY"] as const, "NOT_READY");
  const m = obj(v.market);
  const g = obj(v.guidance);
  const failed = (["guidance", "recording"] as const).filter((step) => arr(v.failed_steps, 4).includes(step));
  return {
    version: 1, status: "assessed", assessment_id: text(v.assessment_id, 64) || undefined, ...(failed.length ? { failed_steps: failed } : {}), product_id: num(v.product_id) ?? undefined,
    assessed_at: iso(v.assessed_at) ?? undefined, economics_run_id: text(v.economics_run_id, 64), verdict: v.verdict as BriefVerdict,
    market: m ? { status: oneOf(m.status, ["serviced", "not_serviced", "unknown"] as const, "unknown"), target_country: country(m.target_country),
      explanation: text(m.explanation, 600) } : null,
    readiness: {
      status, holds_budget: status === "NOT_READY" && r?.holds_budget === true,
      ...(status !== "NOT_READY" && (r?.launch === "blocked" || r?.launch === "unconfirmed") ? { launch: r.launch } : {}), explanation: text(r?.explanation, 600),
      checks: arr(r?.checks, 12).map((x) => {
        const c = obj(x);
        return c && typeof c.label === "string" ? { key: text(c.key, 40), label: text(c.label, 80),
          status: oneOf(c.status, ["pass", "attention", "fail", "unknown"] as const, "unknown"), blocking: c.blocking === true,
          evidence: text(c.evidence, 600), fix: optText(c.fix, 400) } : null;
      }).filter(nonNull),
    },
    guidance: {
      given: g?.given === true && v.verdict !== "BLOCKED", reason: optText(g?.reason, 400),
      geography: parseGeography(g?.geography), channels: parseChannels(g?.channels), interests: parseInterests(g?.interests),
    },
    ...parseLocationScope(v.location_scope),
  };
}

// ── Wording ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const UNAVAILABLE_TEXT: Record<AssessmentUnavailableReason, string> = {
  shop_not_connected: "Connect your Shopify store so the product can be assessed.",
  product_not_identified: "This brief is not linked to a product in your store, so no locations, channels or interests are suggested.",
  economics_unavailable: "The product's economics could not be calculated, so it could not be assessed. No locations, channels or interests are suggested.",
  assessment_error: "The product could not be assessed just now. No locations, channels or interests are suggested until it is.",
};
const READINESS_LABELS = { READY: "Ready to advertise", NEEDS_ATTENTION: "Ready to advertise, with things to improve", NOT_READY: "Not ready to advertise" } as const;
/** Before what the merchant can improve comes whether anybody can open the page the ad leads to. */
const LAUNCH_LABELS: Record<BriefLaunch, string> = { blocked: "Not ready to launch", unconfirmed: "Check the product page before you launch" };
const readinessLabel = (status: keyof typeof READINESS_LABELS, verdict: BriefVerdict | undefined) =>
  (status !== "NOT_READY" && verdict === "DO_NOT_LAUNCH" ? "Can be advertised, but likely to lose money" : READINESS_LABELS[status]);
/**
 * The readiness as the writer reads it. Whether the store is open yet is for the merchant: it is no reason to write a weaker or a
 * different ad, so it is not mentioned here.
 */
export const readinessForWriter = (a: BriefAssessment): string | null => (a.status === "assessed" && a.readiness ? readinessLabel(a.readiness.status, a.verdict) : null);
const CHECK_LABELS: Record<ReadinessCheckStatus, string> = { pass: "Pass", attention: "Needs attention", fail: "Fails", unknown: "Not known" };
const SEED_SOURCES: Record<string, string> = { category: "Shopify category", product_type: "product type", specification: "specification", title: "title",
  hypothesis: "AI hypothesis" };
const pct = (share: number) => `${Math.round(share * 100)}%`;
const people = (n: number) => n.toLocaleString("en-GB");
export { countryName };

export interface BriefAssessmentText {
  available: boolean;
  /** Why nothing is assessed, or why no guidance is given. */
  note: string | null;
  readiness: { status: "READY" | "NEEDS_ATTENTION" | "NOT_READY"; launch: BriefLaunch | null; label: string; explanation: string;
    checks: Array<{ key: string; label: string; status: ReadinessCheckStatus; status_label: string; evidence: string; fix: string | null; blocking: boolean }> } | null;
  market: string | null;
  locations: { heading: string; places: string[]; explanation: string } | null;
  cross_border: string[];
  channels: { explanation: string; lines: string[] } | null;
  interests: { names: string[]; lines: string[]; explanation: string; not_found: string[] } | null;
}

/** The location limit, said wherever a brief says where to advertise, and where it says no place. */
export function locationScopeText(scope: BriefLocationScope): string {
  const names = scope.countries.map(countryName).sort((a, b) => a.localeCompare(b, "en")).join(", ");
  return scope.mode === "allowed_only" ? `Location limit: advertise this product only in ${names}.` : `Location limit: do not advertise this product in ${names}.`;
}

/** The only wording for a brief's assessment. */
export function describeBriefAssessment(a: BriefAssessment): BriefAssessmentText {
  const limit = a.location_scope ? locationScopeText(a.location_scope) : null;
  const withLimit = (text: string | null) => [text, limit].filter(Boolean).join(" ") || null;
  if (a.status === "unavailable" || !a.readiness) {
    return { available: false, note: withLimit(UNAVAILABLE_TEXT[a.unavailable_reason ?? "assessment_error"]), readiness: null, market: null, locations: null,
      cross_border: [], channels: null, interests: null };
  }
  const r = a.readiness;
  const g = a.guidance;
  const geo = g?.given ? g.geography : null;
  const places = geo ? (geo.cities.length ? geo.cities : geo.regions) : [];
  const ch = g?.given ? g.channels : null;
  const it = g?.given ? g.interests : null;
  return {
    available: true,
    note: g?.given ? null : withLimit(g?.reason ?? null),
    readiness: { status: r.status, launch: r.launch ?? null, label: r.launch ? LAUNCH_LABELS[r.launch] : readinessLabel(r.status, a.verdict), explanation: r.explanation,
      checks: r.checks.map((c) => ({ key: c.key, label: c.label, status: c.status,
        status_label: c.status === "fail" && !c.blocking ? "Stops the launch" : CHECK_LABELS[c.status], evidence: c.evidence, fix: c.fix, blocking: c.blocking })) },
    market: a.market?.explanation || null,
    locations: geo ? {
      heading: `Where buyers are in ${countryName(geo.target_country)}`,
      places: places.map((p) => `${p.name} · ${p.orders} orders (${pct(p.share)})`),
      explanation: withLimit(geo.explanation) ?? "",
    } : g?.given && limit ? { heading: "Where to advertise", places: [], explanation: limit } : null,
    cross_border: geo ? geo.cross_border.map((c) => `${countryName(c.country)}: ${c.orders} paid orders (${pct(c.share)}). `
      + (c.recommended ? "Shopify can sell and deliver there; test it as a separate campaign with its own budget, apart from the home market."
        : c.serviceability === "not_serviced" ? "Shopify cannot sell or deliver there yet, so it is not recommended."
        : "Whether Shopify can sell and deliver there is not known, so it is not recommended.")) : [],
    channels: ch ? {
      explanation: ch.explanation,
      lines: ch.channels.map((c) => `${c.label}: ${pct(c.share)} of orders with a recorded visit (${c.orders})${c.status === "supported" ? ", sells the product" : ""}; `
        + `${pct(c.first_order_share)} were first orders`),
    } : null,
    interests: it ? {
      names: it.interests.map((i) => i.display_name),
      lines: it.interests.map((i) => `${i.display_name} (Meta ID ${i.meta_id}; ${people(i.audience_lower)}${i.audience_upper ? `–${people(i.audience_upper)}` : "+"} people): `
        + (i.found_by === "search" ? `matches the ${SEED_SOURCES[i.seed_source] ?? i.seed_source} "${i.seed_term}"` : `suggested by Meta from ${i.seed_term}`)
        + `; confirmed ${i.verified_at.slice(0, 10)}, Marketing API ${i.api_version}`),
      explanation: it.explanation,
      not_found: it.not_found,
    } : null,
  };
}

/**
 * The NOT_READY hold (order of authority, 3): when readiness fails a blocking check, no amount is shown until it is fixed.
 * When the economics check is the blocking one, the economics already shows no amount, with its own reasons.
 */
export const budgetHeld = (a: BriefAssessment | null | undefined): boolean =>
  a?.status === "assessed" && a.readiness?.holds_budget === true && !a.readiness.checks.some((c) => c.key === "economics" && c.blocking);

export function holdBudgetText<T extends BudgetPlanText>(budget: T, a: BriefAssessment | null | undefined): T {
  if (!budgetHeld(a)) return budget;
  const blocking = (a!.readiness?.checks ?? []).filter((c) => c.blocking);
  return { ...budget, heading: "Budget held: not ready to advertise", daily: "Held", total: "Held", duration: "Not set",
    explanation: `${blocking.map((c) => `${c.label}: ${c.evidence}`).join(" ")} No amount is shown until this is fixed. The economics are unchanged.`.trim() };
}

/**
 * What a brief says beside the event it aims for. The goal is Omnitarget's choice; whether Meta receives that event is a fact
 * about the store, and Omnitarget has never checked it with Meta. A connection, or the merchant's own word, is said as just that.
 */
export function describeEventTracking(event: string, a: BriefAssessment | null | undefined): { label: string; text: string } {
  const name = event === "AddToCart" ? "Add to Cart" : event === "InitiateCheckout" ? "Initiate Checkout" : event;
  const check = `Check in Meta Events Manager that the ${name} event is active and receiving recent website events before you publish.`;
  const tracking = event === "Purchase" && a?.status === "assessed" ? a.readiness?.checks.find((one) => one.key === "tracking") : undefined;
  if (tracking?.status === "pass") {
    return { label: "Purchase tracking: set up, not checked with Meta", text: `${tracking.evidence} Omnitarget has not checked that Meta receives these events. ${check}` };
  }
  return {
    label: `${name} tracking: not confirmed`,
    text: `${name} is the goal chosen for this campaign, not proof that it is being measured. ${tracking ? `${tracking.evidence} ` : ""}Until Meta receives the event, it cannot aim for it or report it. ${check}`,
  };
}

/** Plain-text lines for the readiness and guidance sections (the clipboard brief). */
export function assessmentTextLines(a: BriefAssessment): { readiness: string[]; targeting: string[] } {
  const t = describeBriefAssessment(a);
  if (!t.available) return { readiness: [t.note ?? ""], targeting: [t.note ?? ""] };
  const readiness = [`${t.readiness!.label}. ${t.readiness!.explanation}`,
    ...t.readiness!.checks.filter((c) => c.status !== "pass").map((c) => `${c.label} (${c.status_label}): ${c.evidence}${c.fix ? ` Fix: ${c.fix}` : ""}`)];
  if (t.note) return { readiness, targeting: [t.note] };
  return {
    readiness,
    targeting: [
      ...(t.locations ? [`${t.locations.heading}: ${t.locations.places.join("; ") || "no single place holds enough orders"}`, t.locations.explanation] : []),
      ...t.cross_border.map((line) => `Abroad: ${line}`),
      ...(t.channels ? [`Channels: ${t.channels.explanation}`, ...t.channels.lines.map((l) => `  ${l}`)] : []),
      ...(t.interests ? [`Meta interests: ${t.interests.explanation}`, ...t.interests.lines.map((l) => `  ${l}`)] : []),
    ],
  };
}
