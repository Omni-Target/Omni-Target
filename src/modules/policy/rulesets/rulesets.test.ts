import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CHANNEL_LABELS } from "@/modules/intelligence/channels";

/**
 * Phase 6.5, task 6.5-1: structural checks of the draft Meta ruleset (meta/v1.json) and the channel registry
 * (channels.json). These tests read the governed files as data; they do not evaluate any product.
 */
const root = process.cwd();
const RULESET_PATH = "src/modules/policy/rulesets/meta/v1.json";
const read = (path: string): unknown => JSON.parse(readFileSync(join(root, path), "utf8"));

interface Quote { source?: string; url?: string; retrieved_at?: string; quote?: string }
interface Rule { id: string; requirement_id: string; url: string; retrieved_at: string; area: string; outcome: string; basis: string; sources: Quote[] }
interface Source { id?: string; url?: string; retrieved_at?: string; basis?: string }
interface Question { id: string; version: number; fact_keys: string[]; valid_for_months: number; answer: { kind: string; options: Array<{ value: string }> } }
interface Outcome { area: string | string[]; when: Record<string, Array<string | null>>; rule?: string; outcome?: string }
interface Requirement { id: string; questions: string[]; outcomes: Outcome[] }
interface Resolution { excluded?: string; grey_zone?: string; match?: string; requirements?: string[] }
interface MapEntry { node: string; areas: Record<string, Resolution> }
interface Ruleset {
  schema_version: number; channel: string; status: string;
  sources: Source[];
  coverage_inventory: { areas: Array<{ id: string; class: string }>; not_reviewed: unknown[] };
  rules: Rule[];
  interpretation_register: Array<{ id: string }>;
  questions: Question[];
  evidence_requirements: Requirement[];
  taxonomy_map: { entries: MapEntry[] };
  special_ad_categories: { never_output: string[] };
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

  it("has no activation record while the status is draft", () => {
    if (ruleset.status === "draft") expect(existsSync(join(root, "src/modules/policy/rulesets/activated.json"))).toBe(false);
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
    for (const a of ruleset.coverage_inventory.areas) expect(["covered", "covered_conservative", "known_always_withheld"]).toContain(a.class);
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
  interface Channels { channels: Array<{ channel: string; mode: string; ruleset?: string }>; unknown: { mode: string; code: string } }
  const registry = read("src/modules/policy/rulesets/channels.json") as Channels;

  it("lists exactly the channels the application knows", () => {
    const ids = registry.channels.map((c) => c.channel);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(Object.keys(CHANNEL_LABELS).sort());
  });

  it("requires the Meta ruleset, which exists, and refuses an unknown channel", () => {
    const meta = registry.channels.find((c) => c.channel === "meta");
    expect(meta?.mode).toBe("required");
    expect(meta?.ruleset).toBe("meta/v1.json");
    expect(existsSync(join(root, "src/modules/policy/rulesets", meta?.ruleset ?? "missing"))).toBe(true);
    expect(registry.unknown).toMatchObject({ mode: "refused", code: "policy_channel_unknown" });
  });
});
