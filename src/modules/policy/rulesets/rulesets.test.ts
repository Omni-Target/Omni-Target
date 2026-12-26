import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { canonicalJson, sha256Hex } from "@/modules/briefs/evidence-package/canonical";
import { CHANNEL_LABELS } from "@/modules/intelligence/channels";

/**
 * Phase 6.5, task 6.5-1: structural checks of the draft Meta ruleset v1 (meta/v1.json), the channel registry
 * (channels.json) and the activation lock (activated.json). These tests read the governed files as data; they do not evaluate any product.
 */
const root = process.cwd();
const RULESET_PATH = "src/modules/policy/rulesets/meta/v1.json";
const read = (path: string): unknown => JSON.parse(readFileSync(join(root, path), "utf8"));

interface Lock { schema_version: number; note: string; activated: Array<{ channel: string; version: number; path: string; commit_sha: string; sha256: string }> }
const lock = read("src/modules/policy/rulesets/activated.json") as Lock;

interface Quote { source?: string; url?: string; retrieved_at?: string; quote?: string }
interface Constraint { type: string; group?: string; reason?: string }
interface Rule {
  id: string; requirement_id: string; url: string; retrieved_at: string; area: string; outcome: string; basis: string; sources: Quote[];
  summary: string; constraints: Constraint[]; register: string | null; decision: string | null;
}
interface Source { id?: string; url?: string; retrieved_at?: string; basis?: string }
interface Question { id: string; version: number; fact_keys: string[]; valid_for_months: number; answer: { kind: string; options: Array<{ value: string }> } }
interface Outcome { area: string | string[]; when: Record<string, Array<string | null>>; rule?: string; outcome?: string }
interface Requirement { id: string; questions: string[]; outcomes: Outcome[] }
interface Resolution { excluded?: string; grey_zone?: string; match?: string; requirements?: string[] }
interface MapEntry { node: string; areas: Record<string, Resolution> }
interface Area {
  id: string; class: string; basis: string; decision?: string; p21_scope?: string; p21_rule?: string; meta_rule?: string;
  taxonomy_nodes?: string[]; not_in_taxonomy?: string; limitation?: string;
  owner_exclusions?: Array<{ decision: string; nodes: string[] }>;
}
interface RegisterEntry { id: string; approver: string | null; approved_at: string | null; next_review: string | null; hard_limit?: string; status: string; approval_ref?: string }
interface OwnerDecision { id: string; date: string; decided_by: string; items: Array<{ id: string; area?: string; text?: string; decision?: string; register?: string[] }>; pending?: string[] }
interface Ruleset {
  schema_version: number; channel: string; status: string;
  approval: { author: string; approver: string; author_is_approver: boolean; g1: { date: string; by: string; approved: string[]; pending: string[]; not_approved_by_g1: string[] } };
  owner_decisions: OwnerDecision[];
  taxonomy: { release: string; status: string; amends: string; withdrawn_releases: Array<{ release: string; published_at: string }> };
  freshness: {
    review_warning_days: number; hard_limit_days: number; oldest_source_retrieved_at: string; source_review_warning_at: string; source_hard_limit_at: string;
    register_next_review: string; register_hard_limit: string;
  };
  sources: Source[];
  coverage_inventory: { areas: Area[]; not_reviewed: unknown[]; not_product_assessable: Array<{ id: string; note?: string }>; expansion_queue: Array<{ vertical: string }> };
  rules: Rule[];
  interpretation_register: RegisterEntry[];
  questions: Question[];
  evidence_requirements: Requirement[];
  signals: { policy: { approval: string; effect: string }; areas: Record<string, { terms: string[]; exclusions: string[] }> };
  taxonomy_map: { entries: MapEntry[] };
  special_ad_categories: { never_output: string[] };
  constraint_catalogue: { text_rules: Record<string, string> };
}

const ruleset = read(RULESET_PATH) as Ruleset;
const areaIds = new Set(ruleset.coverage_inventory.areas.map((a) => a.id));
const rulesById = new Map(ruleset.rules.map((r) => [r.id, r]));
const questionsById = new Map(ruleset.questions.map((q) => [q.id, q]));
const requirementsById = new Map(ruleset.evidence_requirements.map((r) => [r.id, r]));
const sourceIds = new Set(ruleset.sources.map((s) => s.id));
const registerIds = new Set(ruleset.interpretation_register.map((r) => r.id));
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const isIso = (v: unknown) => typeof v === "string" && ISO.test(v) && !Number.isNaN(Date.parse(v));
const AREA_OUTCOMES = ["prohibited", "unresolved", "restricted", "does_not_apply"];
const asList = (v: string | string[]): string[] => (Array.isArray(v) ? v : [v]);

describe("Meta ruleset v1 header", () => {
  it("is the draft Meta ruleset, schema version 1", () => {
    expect(ruleset.schema_version).toBe(1);
    expect(ruleset.channel).toBe("meta");
    expect(ruleset.status).toBe("draft");
  });

  it("was never activated: the lock names no v1", () => {
    expect(lock.activated.filter((e) => e.path === "meta/v1.json" || (e.channel === "meta" && e.version === 1))).toEqual([]);
  });
});

describe("Meta ruleset v1 provenance (FR24)", () => {
  it("gives every rule an id, requirement id, https url, ISO retrieval time, basis, outcome and a quote from a known source", () => {
    const problems: string[] = [];
    const seen = new Set<string>();
    for (const r of ruleset.rules) {
      if (!r.id) problems.push("a rule has no id");
      if (seen.has(r.id)) problems.push(`${r.id}: duplicate rule id`);
      seen.add(r.id);
      if (!r.requirement_id) problems.push(`${r.id}: no requirement_id`);
      if (typeof r.url !== "string" || !r.url.startsWith("https://")) problems.push(`${r.id}: url is not https`);
      if (!isIso(r.retrieved_at)) problems.push(`${r.id}: retrieved_at is not an ISO timestamp`);
      if (!["verified", "v1_restriction", "assumption"].includes(r.basis)) problems.push(`${r.id}: basis ${r.basis}`);
      if (!AREA_OUTCOMES.includes(r.outcome)) problems.push(`${r.id}: outcome ${r.outcome}`);
      if (!areaIds.has(r.area)) problems.push(`${r.id}: area ${r.area} is not an assessed area`);
      if (!Array.isArray(r.sources) || r.sources.length < 1) problems.push(`${r.id}: no source quote`);
      for (const q of r.sources ?? []) {
        if (typeof q.quote !== "string" || !q.quote.trim()) problems.push(`${r.id}: empty quote`);
        if (!q.source || !sourceIds.has(q.source)) problems.push(`${r.id}: quote source ${q.source} is not in sources`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("gives every source an id, url, retrieval time and basis", () => {
    const problems: string[] = [];
    const seen = new Set<string>();
    for (const s of ruleset.sources) {
      if (!s.id) problems.push("a source has no id");
      else if (seen.has(s.id)) problems.push(`${s.id}: duplicate source id`);
      if (s.id) seen.add(s.id);
      if (!s.url) problems.push(`${s.id}: no url`);
      if (!isIso(s.retrieved_at)) problems.push(`${s.id}: retrieved_at is not an ISO timestamp`);
      if (!s.basis) problems.push(`${s.id}: no basis`);
    }
    expect(problems).toEqual([]);
  });
});

describe("Meta ruleset v1 coverage inventory", () => {
  it("leaves no section not reviewed and uses only the known area classes", () => {
    expect(ruleset.coverage_inventory.not_reviewed).toEqual([]);
    for (const a of ruleset.coverage_inventory.areas) expect(["covered", "covered_conservative", "v1_disallowed", "known_always_withheld"]).toContain(a.class);
  });

  it("keeps Luggage & Bags as the first expansion, outside V1 coverage, and spam not product-assessable (G1, 2026-12-08)", () => {
    expect(ruleset.coverage_inventory.expansion_queue.map((e) => e.vertical)).toEqual(["lb"]);
    expect(ruleset.taxonomy_map.entries.filter((e) => e.node === "lb" || e.node.startsWith("lb-"))).toEqual([]);
    expect(ruleset.coverage_inventory.areas.find((a) => a.id === "signal_disruption")?.class).toBe("covered");
    expect(ruleset.coverage_inventory.not_product_assessable.find((x) => x.id === "business_assets")?.note).toContain("Spam stays not product-assessable");
  });
});

/** Omnitarget V1 disallowed-ad categories, recorded verbatim from the product owner's decision of 2026-12-08. */
const P21_ITEMS: Record<string, { area: string; text: string }> = {
  "P21-1": { area: "financial_insurance", text: "Financial products and services: all credit products, loans, insurance and investment products." },
  "P21-2": { area: "gambling", text: "Gambling and betting: online gambling, casinos, lotteries, raffles, sweepstakes, retail prize promotions and free-to-play games." },
  "P21-3": {
    area: "cryptocurrency",
    text: "Non-trading cryptocurrency products: all crypto products other than trading platforms. Crypto trading platforms require prior written Meta permission and recognised licensing. V1 cannot verify these authorisations, so trading platforms must remain withheld until verification is available.",
  },
  "P21-4": { area: "social_issues_elections_politics", text: "Political and social-issue products: products promoting political candidates, parties, elections or social-issue causes. Withheld in every country." },
  "P21-5": { area: "housing", text: "Housing products and services: property sales, rentals and housing listings." },
  "P21-6": { area: "employment", text: "Employment products and services: job listings, recruitment and employment services." },
};
const ownerDecision = (id: string) => ruleset.owner_decisions.find((d) => d.id === id);
const requirement = (id: string) => requirementsById.get(id) as Requirement;
/** Rules a requirement gives an area for one answer value (no other answer set). */
const rulesFor = (rq: Requirement, area: string, question: string, value: string) =>
  rq.outcomes.filter((o) => asList(o.area).includes(area) && o.rule && (o.when[question] ?? []).includes(value)).map((o) => o.rule as string).sort();
/** Resolution of each area on a node's path: Shopify ids extend their parent's id, and a deeper entry replaces an area's resolution. */
const pathResolution = (node: string): Record<string, Resolution> => {
  const parts = node.split("-");
  const res: Record<string, Resolution> = {};
  for (let i = 1; i <= parts.length; i++) {
    const entry = ruleset.taxonomy_map.entries.find((e) => e.node === parts.slice(0, i).join("-"));
    if (entry) Object.assign(res, entry.areas);
  }
  return res;
};

describe("Meta ruleset v1 P21 (Omnitarget V1 disallowed categories, product owner, 2026-12-08)", () => {
  it("records the owner's decision verbatim, dated, with the owner as decider and the product-level boundary", () => {
    const p21 = ownerDecision("P21");
    expect(p21).toMatchObject({ date: "2026-12-08", decided_by: "product owner" });
    expect(Object.fromEntries((p21?.items ?? []).map((i) => [i.id, { area: i.area, text: i.text }]))).toEqual(P21_ITEMS);
    expect((p21 as unknown as { boundary: string }).boundary).toContain("never classifies generated ad messages");
  });

  it("gives each P21 area its class, decision, exact scope, its Omnitarget rule and Meta's separate rule", () => {
    const problems: string[] = [];
    for (const [item, { area, text }] of Object.entries(P21_ITEMS)) {
      const a = ruleset.coverage_inventory.areas.find((x) => x.id === area);
      if (!a) { problems.push(`${area}: missing`); continue; }
      if (a.class !== "v1_disallowed" || a.basis !== "v1_restriction" || a.decision !== item || a.p21_scope !== text) problems.push(`${area}: class, basis, decision or scope`);
      if (!a.not_in_taxonomy) problems.push(`${area}: no not_in_taxonomy note`);
      const own = rulesById.get(a.p21_rule ?? "");
      const meta = rulesById.get(a.meta_rule ?? "");
      if (!own || own.area !== area || own.decision !== item) problems.push(`${area}: P21 rule ${a.p21_rule}`);
      if (!meta || meta.area !== area || meta.basis !== "verified") problems.push(`${area}: Meta rule ${a.meta_rule} must be a separate verified rule`);
      if (item === "P21-3") {
        if (own?.outcome !== "prohibited") problems.push("P21-3: non-trading crypto must be prohibited");
        if (meta?.outcome !== "restricted" || meta.decision !== "P21-3" || !meta.constraints.some((c) => c.type === "external_authorisation")) problems.push("P21-3: trading platforms must stay withheld pending authorisation, not prohibited");
      } else if (own?.outcome !== "prohibited" || own.basis !== "v1_restriction") problems.push(`${area}: P21 rule must be a prohibited V1 restriction`);
    }
    expect(problems).toEqual([]);
  });

  it("labels every V1 restriction with a register entry or an owner decision, and ties each decision to its area", () => {
    const problems: string[] = [];
    for (const r of ruleset.rules) {
      if (r.basis === "v1_restriction" && !r.register && !r.decision) problems.push(`${r.id}: V1 restriction with no register entry or owner decision`);
      if (r.decision && P21_ITEMS[r.decision]?.area !== r.area) problems.push(`${r.id}: decision ${r.decision} is not an item for ${r.area}`);
      if (r.register && !registerIds.has(r.register)) problems.push(`${r.id}: register ${r.register} does not exist`);
    }
    expect(problems).toEqual([]);
  });

  it("keeps special ad category candidates (P18) on Meta's rules, independent of P21", () => {
    const sac = (id: string) => rulesById.get(id)?.constraints.find((c) => c.type === "sac_candidate")?.group;
    expect(sac("fin.withheld")).toBe("financial_products_services");
    expect(sac("gam.withheld")).toBe("online_gambling_and_gaming");
    expect(sac("siep.withheld")).toBe("issues_elections_politics");
    expect(sac("sac.housing")).toBe("housing");
    expect(sac("sac.employment")).toBe("employment");
  });

  it("asks the owner, applying P21-1 only to credit, loans, insurance and investment, and keeps crypto trading withheld rather than prohibited", () => {
    const fin = requirement("REQ-financial-offer");
    for (const v of ["credit", "loans", "insurance", "investment"]) expect(rulesFor(fin, "financial_insurance", "financial_offer", v)).toEqual(["fin.p21_disallowed", "fin.withheld"]);
    for (const v of ["other_financial", "crypto_trading"]) expect(rulesFor(fin, "financial_insurance", "financial_offer", v)).toEqual(["fin.withheld"]);
    expect(rulesFor(fin, "cryptocurrency", "financial_offer", "crypto_trading")).toEqual(["cry.trading_platform_withheld"]);
    expect(rulesFor(fin, "cryptocurrency", "financial_offer", "crypto_other")).toEqual(["cry.p21_non_trading_disallowed"]);
    const housing = requirement("REQ-housing-offer");
    expect(rulesFor(housing, "housing", "housing_offer", "sells_rents_or_lists")).toEqual(["hou.p21_disallowed", "sac.housing"]);
    expect(rulesFor(housing, "housing", "housing_offer", "other_property_service")).toEqual(["sac.housing"]);
    const employment = requirement("REQ-employment-offer");
    expect(rulesFor(employment, "employment", "employment_offer", "jobs_or_recruitment")).toEqual(["emp.p21_disallowed", "sac.employment"]);
    expect(rulesFor(employment, "employment", "employment_offer", "other_hr")).toEqual(["sac.employment"]);
  });

  it("splits the design answer so political and social-issue designs both meet P21-4 and Meta's SIEP rule", () => {
    const options = questionsById.get("design_depiction")?.answer.options.map((o) => o.value) ?? [];
    expect(options).toEqual(expect.arrayContaining(["political", "social_issue"]));
    expect(options).not.toContain("political_social");
    const design = requirement("REQ-design");
    for (const v of ["political", "social_issue"]) expect(rulesFor(design, "social_issues_elections_politics", "design_depiction", v)).toEqual(["siep.p21_disallowed", "siep.withheld"]);
  });

  it("maps P21 only on existing nodes that name the area, and leaves every such node unable to be allowed", () => {
    const problems: string[] = [];
    for (const { area } of Object.values(P21_ITEMS)) {
      const a = ruleset.coverage_inventory.areas.find((x) => x.id === area);
      for (const node of a?.taxonomy_nodes ?? []) {
        const res = pathResolution(node);
        if (!res[area] || "excluded" in res[area]) problems.push(`${area}/${node}: the node does not resolve the area`);
        const unmapped = [...areaIds].filter((x) => !(x in res));
        if (unmapped.length === 0 && !Object.values(res).some((r) => "grey_zone" in r)) problems.push(`${area}/${node}: fully mapped with no grey zone, so it could be allowed`);
      }
    }
    expect(ruleset.coverage_inventory.areas.find((x) => x.id === "gambling")?.taxonomy_nodes).toEqual([]);
    expect(problems).toEqual([]);
  });

  it("does not extend the military-uniform 18+ match to standalone insignia, badges or patches", () => {
    for (const node of ["aa-1-24-4-3", "aa-1-24-4-5"]) {
      const weapons = ruleset.taxonomy_map.entries.find((e) => e.node === node)?.areas.weapons;
      expect(weapons?.requirements).toEqual(["REQ-design"]);
      expect(weapons?.match).toBeUndefined();
    }
  });
});

describe("Meta ruleset v1 approval (G1, 2026-12-08)", () => {
  it("names the product owner as approver, not the authoring agent, and records the final G1 approvals with only P22 open", () => {
    expect(ruleset.status).toBe("draft");
    expect(ruleset.approval).toMatchObject({ approver: "product owner", author_is_approver: false, g1: { date: "2026-12-08", by: "product owner" } });
    const approved = ruleset.approval.g1.approved.join("\n");
    for (const item of ["P21 and its six disallowed-ad scopes", "P21 taxonomy mappings and owner questions", "gaming-equipment exclusion", "all 14 entries",
      "taxonomy pin 2026-08", "signal terms, exclusions and matching order", "the G1-15 amendment", "generated-copy constraint only", "Luggage & Bags",
      "approver, separate from the authoring agent"]) {
      expect(approved).toContain(item);
    }
    expect(ruleset.approval.g1.pending).toHaveLength(1);
    expect(ruleset.approval.g1.pending[0]).toMatch(/^P22/);
    expect(ruleset.signals.policy.approval).toMatch(/^Approved by the product owner at G1 on 2026-12-08/);
    expect(ruleset.signals.policy.approval).toContain("amended by the product owner on 2026-12-08 (G1-15-A1)");
    expect(ownerDecision("G1-2026-12-08")).toMatchObject({ date: "2026-12-08", decided_by: "product owner" });
    expect(ownerDecision("G1-2026-12-08")?.pending).toEqual([expect.stringMatching(/^P22/)]);
  });

  it("approves no future capability: activation, the engine, later tasks and coverage expansions stay outside G1", () => {
    const notApproved = ruleset.approval.g1.not_approved_by_g1.join("\n");
    for (const item of ["activation", "6.5-2", "P24", "Luggage & Bags coverage", "gambling services", "crypto trading-platform authorisations", "6.5-6"]) expect(notApproved).toContain(item);
  });

  it("approves all 14 register entries for 60 days, within the 90-day hard limit", () => {
    expect(ruleset.interpretation_register).toHaveLength(14);
    for (const r of ruleset.interpretation_register) {
      expect(r).toMatchObject({ approver: "product owner", approved_at: "2026-12-08", next_review: "2027-02-06", hard_limit: "2027-03-08", status: "approved", approval_ref: "G1-2026-12-08" });
    }
    expect(ruleset.freshness).toMatchObject({ review_warning_days: 60, hard_limit_days: 90, register_next_review: "2027-02-06", register_hard_limit: "2027-03-08" });
    const day = 24 * 60 * 60 * 1000;
    const oldest = Date.parse(ruleset.freshness.oldest_source_retrieved_at);
    expect(Date.parse(ruleset.freshness.source_review_warning_at)).toBe(oldest + 60 * day);
    expect(Date.parse(ruleset.freshness.source_hard_limit_at)).toBe(oldest + 90 * day);
  });

  it("pins taxonomy 2026-08 as approved, amending P8, with the withdrawn 2026-10 and 2026-11 releases recorded", () => {
    expect(ruleset.taxonomy).toMatchObject({ release: "2026-08", status: "approved" });
    expect(ruleset.taxonomy.amends).toContain("P8");
    expect(ruleset.taxonomy.withdrawn_releases.map((r) => r.release).sort()).toEqual(["2026-10", "2026-11"]);
  });

  it("treats the sexual-wellness health focus as a generated-copy constraint", () => {
    expect(ruleset.constraint_catalogue.text_rules.health_focus_not_pleasure).toContain("generated-copy constraint, not a product-eligibility rule");
  });
});

describe("Meta ruleset v1 signals (approved at G1, 2026-12-08)", () => {
  const sig = ruleset.signals.areas;
  it("keeps 'replica' as a document signal, with no broad or document-naming exclusion", () => {
    const docs = sig.prohibited_documents;
    expect(docs.terms).toEqual(expect.arrayContaining(["replica", "fake id", "passport prop", "counterfeit"]));
    expect(docs.exclusions).not.toContain("movie replica");
    const forbidden = /\b(passports?|ids?|licen[cs]es?|banknotes?|money|currency|badges?|cards?|certificates?|documents?|diplomas?|guns?|pistols?|rifles?|revolvers?|firearms?|carbines?|shields?|stamps?|notes?|bills?|coins?)\b/;
    for (const x of docs.exclusions) expect(x).not.toMatch(forbidden);
    for (const x of docs.exclusions.filter((e) => e.includes("replica"))) expect(x.split(/\s+/).length).toBeGreaterThan(1);
  });

  it("excludes nicotine negations without masking any other tobacco signal", () => {
    const tob = sig.tobacco;
    expect(tob.terms).toEqual(expect.arrayContaining(["nicotine", "vape", "with or without nicotine"]));
    expect(tob.exclusions).toEqual(expect.arrayContaining(["nicotine-free", "nicotine free", "no nicotine", "without nicotine"]));
    const otherTerms = tob.terms.filter((t) => t !== "nicotine" && !t.includes(" "));
    for (const x of tob.exclusions.filter((e) => e.includes("nicotine"))) for (const t of otherTerms) expect(x.includes(t)).toBe(false);
  });

  it("gives each P21 area without a category its signal words", () => {
    for (const area of ["gambling", "cryptocurrency", "financial_insurance", "housing", "employment", "social_issues_elections_politics"]) expect(sig[area]?.terms.length).toBeGreaterThan(0);
  });

  it("keeps signals weak evidence (P7): a hit can only make a cleared area unresolved", () => {
    expect(ruleset.signals.policy.effect).toContain("it makes the area unresolved");
    expect(ruleset.signals.policy.effect).toContain("A signal never clears or softens an outcome");
  });
});

/** Physical gaming equipment the product owner placed outside P21-2 (decision P21-2-EQUIPMENT, 2026-12-08). */
const GAMING_EQUIPMENT: Record<string, string> = {
  "tg-2-3": "Bingo Sets", "tg-2-10": "Poker Chip Accessories", "tg-2-11": "Poker Chips & Sets", "tg-2-13": "Roulette Wheels & Sets",
  "tg-2-14": "Slot Machines", "el-1-7": "Bingo Machines", "el-1-10": "Pachinko & Pachislot Machines",
};

/** The P21-2 gambling phrases the product owner approved (G1-15, amended by G1-15-A1 on 2026-12-08), and the three broader terms removed. */
const APPROVED_GAMBLING_PHRASES = ["retail prize promotion", "retail prize promotions", "free-to-play game", "free-to-play games", "free to play game", "free to play games"];
const REMOVED_GAMBLING_TERMS = ["prize promotion", "prize promotions", "free-to-play"];

describe("Meta ruleset v1 P21-2 gambling: equipment exclusion and coverage limits", () => {
  const gambling = ruleset.coverage_inventory.areas.find((a) => a.id === "gambling");
  const gamblingTerms = ruleset.signals.areas.gambling.terms;

  it("records the owner's equipment exclusion as an amendment of P21-2, listing the seven categories", () => {
    const d = ownerDecision("P21-2-EQUIPMENT") as unknown as { date: string; decided_by: string; amends: string; taxonomy_nodes: string[]; effect: string } | undefined;
    expect(d).toMatchObject({ date: "2026-12-08", decided_by: "product owner", amends: "P21-2" });
    expect([...(d?.taxonomy_nodes ?? [])].sort()).toEqual(Object.keys(GAMING_EQUIPMENT).sort());
    expect(d?.effect).toContain("not_covered under P25");
    expect(d?.effect).toContain("not a gambling prohibition");
    expect(gambling?.owner_exclusions?.map((x) => x.decision)).toEqual(["P21-2-EQUIPMENT"]);
  });

  it("never maps gaming equipment to the gambling area, and leaves it outside assessed coverage (not_covered)", () => {
    for (const node of Object.keys(GAMING_EQUIPMENT)) {
      const res = pathResolution(node);
      expect(res.gambling).toBeUndefined();
      expect([...areaIds].some((a) => !(a in res))).toBe(true);
    }
    expect(gambling?.taxonomy_nodes).toEqual([]);
  });

  it("reaches the P21-2 rules from no map entry or requirement, so a gambling signal can only make the area unresolved", () => {
    for (const e of ruleset.taxonomy_map.entries) if (e.areas.gambling) expect(Object.keys(e.areas.gambling)).toEqual(["excluded"]);
    for (const rq of ruleset.evidence_requirements) for (const o of rq.outcomes) expect(o.rule ?? "").not.toMatch(/^gam\./);
    expect(rulesById.get("gam.p21_disallowed")).toMatchObject({ outcome: "prohibited", decision: "P21-2" });
    expect(gambling?.limitation).toContain("not approved by G1");
  });

  it("records the owner's amendment G1-15-A1: the six exact P21-2 phrases, without the three broader terms", () => {
    const d = ownerDecision("G1-15-A1") as unknown as { date: string; decided_by: string; amends: string; approved_phrases: string[]; removed_terms: string[]; effect: string } | undefined;
    expect(d).toMatchObject({ date: "2026-12-08", decided_by: "product owner", amends: "G1-15" });
    expect(d?.approved_phrases).toEqual(APPROVED_GAMBLING_PHRASES);
    expect(d?.removed_terms).toEqual(REMOVED_GAMBLING_TERMS);
    expect(d?.effect).toContain("never prohibited");
  });

  it("detects retail prize promotions and free-to-play games with the six exact phrases only, and no broad or equipment words", () => {
    expect(gamblingTerms).toEqual(expect.arrayContaining([...APPROVED_GAMBLING_PHRASES, "prize draw", "prize draws", "casino", "lottery", "raffle", "sweepstakes", "betting", "gambling"]));
    for (const removed of REMOVED_GAMBLING_TERMS) expect(gamblingTerms).not.toContain(removed);
    // No broader synonym or equivalent pattern replaces them: the only promotion and play terms are the approved phrases.
    expect(gamblingTerms.filter((t) => /promotion|play/.test(t)).sort()).toEqual([...APPROVED_GAMBLING_PHRASES].sort());
    for (const broad of ["prize", "prizes", "free game", "free games", "game", "games", "play", "free", "win", "winner", "jackpot"]) expect(gamblingTerms).not.toContain(broad);
    for (const t of gamblingTerms) expect(t).not.toMatch(/slot|roulette|poker|chip|bingo|pachinko|pachislot|dice|card/);
  });
});

describe("Meta ruleset v1 taxonomy map", () => {
  it("names assessed areas, keeps each resolution well formed, and lists no node twice", () => {
    const problems: string[] = [];
    const nodes = new Set<string>();
    for (const e of ruleset.taxonomy_map.entries) {
      if (nodes.has(e.node)) problems.push(`${e.node}: node appears twice`);
      nodes.add(e.node);
      for (const [area, res] of Object.entries(e.areas)) {
        const where = `${e.node}/${area}`;
        if (!areaIds.has(area)) problems.push(`${where}: not an assessed area`);
        const keys = Object.keys(res);
        if ("excluded" in res) {
          if (keys.length !== 1 || !res.excluded) problems.push(`${where}: excluded is combined with another component or empty`);
        } else if ("grey_zone" in res) {
          if (keys.length !== 1) problems.push(`${where}: grey_zone is combined with another component`);
          if (!res.grey_zone || !registerIds.has(res.grey_zone)) problems.push(`${where}: grey_zone ${res.grey_zone} is not in the interpretation register`);
        } else {
          if (!("match" in res) && !("requirements" in res)) problems.push(`${where}: no excluded, grey_zone, match or requirements`);
          for (const k of keys) if (k !== "match" && k !== "requirements") problems.push(`${where}: unknown component ${k}`);
        }
        if (res.match !== undefined) {
          const rule = rulesById.get(res.match);
          if (!rule) problems.push(`${where}: match rule ${res.match} does not exist`);
          else if (rule.area !== area) problems.push(`${where}: match rule ${res.match} belongs to ${rule.area}`);
        }
        for (const rq of res.requirements ?? []) if (!requirementsById.has(rq)) problems.push(`${where}: requirement ${rq} does not exist`);
        if (res.requirements && res.requirements.length === 0) problems.push(`${where}: empty requirements list`);
      }
    }
    expect(problems).toEqual([]);
  });
});

describe("Meta ruleset v1 evidence requirements", () => {
  it("uses existing questions, rules of the right area, and answer values the questions define", () => {
    const problems: string[] = [];
    for (const rq of ruleset.evidence_requirements) {
      if (rq.questions.length === 0) problems.push(`${rq.id}: no questions`);
      for (const q of rq.questions) if (!questionsById.has(q)) problems.push(`${rq.id}: question ${q} does not exist`);
      rq.outcomes.forEach((o, i) => {
        const where = `${rq.id}#${i}`;
        const areas = asList(o.area);
        for (const a of areas) if (!areaIds.has(a)) problems.push(`${where}: area ${a} is not an assessed area`);
        if (o.rule !== undefined) {
          const rule = rulesById.get(o.rule);
          if (!rule) problems.push(`${where}: rule ${o.rule} does not exist`);
          else if (areas.length !== 1 || rule.area !== areas[0]) problems.push(`${where}: rule ${o.rule} belongs to ${rule.area}, entry names ${areas.join(",")}`);
        } else if (!o.outcome || !AREA_OUTCOMES.includes(o.outcome)) problems.push(`${where}: neither a rule nor a valid outcome`);
        for (const [key, values] of Object.entries(o.when)) {
          const q = questionsById.get(key);
          if (!rq.questions.includes(key)) problems.push(`${where}: when key ${key} is not a question of ${rq.id}`);
          if (!q) continue;
          const options = new Set(q.answer.options.map((x) => x.value));
          for (const v of values) if (v !== null && !options.has(v)) problems.push(`${where}: ${key} value ${v} is not an option`);
        }
      });
    }
    expect(problems).toEqual([]);
  });

  it("names no metaobject field and uses no confirmed one while the mirror records no metaobject field type (task 6.5-4)", () => {
    // The mirror stores metaobjects.fields as key and value only, so no rule may rely on a metaobject field until a
    // separately approved design mirrors field types. The service also refuses such a ruleset (policy_ruleset_invalid).
    const requirements = ruleset.evidence_requirements as Array<Requirement & { metafields?: Array<{ metaobject?: unknown }> }>;
    expect(requirements.flatMap((rq) => (rq.metafields ?? []).filter((m) => m.metaobject !== undefined).map(() => rq.id))).toEqual([]);
    const confirmed = (ruleset as unknown as { metaobject_fields: { confirmed: Array<{ used_by_rules: string[] }> } }).metaobject_fields.confirmed;
    expect(confirmed.flatMap((c) => c.used_by_rules)).toEqual([]);
  });
});

describe("Meta ruleset v1 questions", () => {
  it("are versioned, name their fact keys, last 12 months and have unique option values", () => {
    const problems: string[] = [];
    for (const q of ruleset.questions) {
      if (!(q.version >= 1)) problems.push(`${q.id}: version ${q.version}`);
      if (!Array.isArray(q.fact_keys) || q.fact_keys.length === 0) problems.push(`${q.id}: no fact_keys`);
      if (q.valid_for_months !== 12) problems.push(`${q.id}: valid_for_months ${q.valid_for_months}`);
      const values = q.answer.options.map((o) => o.value);
      if (new Set(values).size !== values.length) problems.push(`${q.id}: duplicate option values`);
      if (!["single_select", "multi_select"].includes(q.answer.kind)) problems.push(`${q.id}: answer kind ${q.answer.kind}`);
    }
    expect(problems).toEqual([]);
  });
});

describe("Meta ruleset v1 special ad categories", () => {
  it("never outputs CREDIT or ONLINE_GAMBLING_AND_GAMING, and names them nowhere outside special_ad_categories and sources", () => {
    expect(ruleset.special_ad_categories.never_output).toEqual(expect.arrayContaining(["CREDIT", "ONLINE_GAMBLING_AND_GAMING"]));
    const { special_ad_categories: _sac, sources: _sources, ...rest } = ruleset as unknown as Record<string, unknown>;
    void _sac; void _sources;
    const text = JSON.stringify(rest);
    expect(text).not.toContain("CREDIT");
    expect(text).not.toContain("ONLINE_GAMBLING_AND_GAMING");
  });
});

describe("channel registry (channels.json)", () => {
  interface Channels { status: string; channels: Array<{ channel: string; mode: string; ruleset?: string }>; unknown: { mode: string; code: string } }
  const registry = read("src/modules/policy/rulesets/channels.json") as Channels;

  it("lists exactly the channels the application knows", () => {
    const ids = registry.channels.map((c) => c.channel);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(Object.keys(CHANNEL_LABELS).sort());
  });

  it("is active, requires the Meta ruleset v3, which exists, and refuses an unknown channel", () => {
    expect(registry.status).toBe("active");
    const meta = registry.channels.find((c) => c.channel === "meta");
    expect(meta?.mode).toBe("required");
    expect(meta?.ruleset).toBe("meta/v3.json");
    expect(existsSync(join(root, "src/modules/policy/rulesets", meta?.ruleset ?? "missing"))).toBe(true);
    expect(registry.unknown).toMatchObject({ mode: "refused", code: "policy_channel_unknown" });
  });
});

// Task 6.5-4: the lock of activated rulesets (spec "One chain from review to runtime"). The assessment service refuses a
// database ruleset the lock does not name with the same hash, path and commit. It holds what `ruleset.ts lock` printed
// after the rule owner activated v3 on 2026-12-26. Every locked file must still hash to its entry.
describe("activated rulesets lock (activated.json)", () => {
  it("is exactly the lock of the v3 activation, and agrees with the record the rule owner signed for it", () => {
    expect(lock).toEqual({
      schema_version: 1,
      note: "Activated policy rulesets: written by the rule owner's operator command at activation (Phase 6.5, G2) and committed. Each entry's file must hash to its sha256.",
      activated: [{
        channel: "meta", version: 3, path: "meta/v3.json", commit_sha: "fa6e73f7574a7f94d81ef1df96d690123bf3b225",
        sha256: "31e3d3661f728e8deb7cbef214323766852ad92cb4c7f4c5c2bb1a90a4ec2ddc",
      }],
    });
    const [entry] = lock.activated;
    expect(read("architecture/policy-approvals/meta-v3-activate.json")).toMatchObject({
      operation: "activate", channel: entry.channel, version: entry.version, ruleset_path: entry.path, ruleset_commit: entry.commit_sha, content_sha256: entry.sha256,
    });
  });

  it("names, for every entry, a file of that channel and version whose canonical SHA-256 is the entry's", () => {
    for (const entry of lock.activated) {
      const file = read(join("src/modules/policy/rulesets", entry.path)) as { channel: string; version: number };
      expect(sha256Hex(canonicalJson(file)), entry.path).toBe(entry.sha256);
      expect([file.channel, file.version], entry.path).toEqual([entry.channel, entry.version]);
      expect(entry.commit_sha, entry.path).toMatch(/^[0-9a-f]{40}$/);
    }
  });
});
