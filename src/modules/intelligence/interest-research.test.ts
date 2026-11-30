import { describe, expect, it } from "vitest";
import { META_GRAPH_BASE } from "@/lib/meta-api";
import { researchProductInterests, type InterestResearchPorts, type InterestSearchToken, type NewInterestResearch } from "./interest-research";
import { canonicalJson, normaliseStoredResearch, recomputesExactly, type InterestEvidence, type InterestProduct, type StoredInterestResearch } from "./interests";
import { metaInterestAsker, metaInterestUrl, normaliseMetaInterest } from "./meta-interest-search";

/**
 * Phase 5, task 7, with Meta's API mocked: the orchestration and the Meta client together. A fake Graph endpoint answers
 * interest search and suggestions in Meta's JSON shapes (ILLUSTRATIVE interests), checks the token arrives in the
 * Authorization header, and counts requests. Stored runs pass through JSON with sorted keys, as jsonb returns them.
 */
type Raw = Record<string, unknown>;
const searchItem = (id: string, name: string, lower: number, topic: string | null = "Sports and outdoors", extra: Raw = {}): Raw =>
  ({ id, name, audience_size_lower_bound: lower, audience_size_upper_bound: Math.round(lower * 1.18), path: ["Interests", "Additional interests", name],
    description: null, topic, ...extra });
const CATALOGUE: Record<string, Raw[]> = {
  snowboards: [searchItem("6003071930229", "Snowboard", 8_879_634), searchItem("6003125858988", "Transworld Snowboarding", 1_001_709, "News and entertainment", { disambiguation_category: "Magazine" })],
  "mountain snowboard": [searchItem("6003071930229", "Snowboard", 8_879_634)],
  snowboarding: [searchItem("6003512053894", "Snowboarding (skiing and snowboarding)", 109_337_720)],
  "backcountry snowboarding": [searchItem("6003136448208", "Backcountry snowboarding", 7_200_000)],
  "ski wax": [searchItem("6003000000001", "Ski wax", 450_000, "Hobbies and activities")],
  wax: [searchItem("6003000000002", "Wax (chemical compound)", 9_000_000, "Business and industry")],
};
const SUGGESTIONS: Record<string, Raw[]> = {
  '["snowboard"]': [
    { id: "6003512053894", name: "Snowboarding (skiing and snowboarding)", path: ["Interests", "Sports (sports)", "Snowboarding (skiing and snowboarding)"], audience_size: 426_030_669, topic: null },
    { id: "6003136448208", name: "Backcountry snowboarding", path: ["Interests", "Additional interests", "Backcountry snowboarding"], audience_size: 8_507_810, topic: null },
  ],
};

interface Call { url: URL; auth: string | null }
function fakeMeta(options: { refuse?: string[]; status?: number } = {}) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const auth = new Headers(init?.headers).get("authorization");
    calls.push({ url, auth });
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    if (options.status) return json({ error: { message: "An unexpected error has occurred.", type: "OAuthException", code: 2 } }, options.status);
    if (options.refuse?.some((t) => auth === `Bearer ${t}`)) {
      return json({ error: { message: "Error validating access token: Session has expired", type: "OAuthException", code: 190 } }, 400);
    }
    if (url.searchParams.get("type") === "adinterest") return json({ data: CATALOGUE[(url.searchParams.get("q") ?? "").toLowerCase()] ?? [] });
    if (url.searchParams.get("type") === "adinterestsuggestion") return json({ data: SUGGESTIONS[(url.searchParams.get("interest_list") ?? "").toLowerCase()] ?? [] });
    return json({ error: { message: "Unsupported", code: 100 } }, 400);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const product = (p: Partial<InterestProduct>): InterestProduct => ({ product_id: 1, title: "Item", product_type: null, vendor: null, category: null,
  status: "active", is_gift_card: false, price: null, specifications: [], ...p });
const EVIDENCE: InterestEvidence = { store_median_price: 500, products: [
  product({ product_id: 11, title: "Freeride Mountain Snowboard #027781", product_type: "Snowboards", price: 699.95 }),
  product({ product_id: 12, title: "Selling Plans Ski Wax", product_type: "accessories", price: 24.95 }),
  product({ product_id: 13, title: "Gift Card", is_gift_card: true }),
  product({ product_id: 14, title: "Test Omni Product #1", product_type: "Test Gear" }),
] };

function memoryPorts(tokens: InterestSearchToken[], fetchImpl: typeof fetch, clock: { now: Date }, evidence = EVIDENCE) {
  const records: Array<NewInterestResearch & { id: string }> = [];
  const ports: InterestResearchPorts = {
    evidence: async (_shop, ids) => ({ ...evidence, products: evidence.products.filter((p) => ids.includes(p.product_id)) }),
    latest: async (_shop, ids) => ids.flatMap((id) => {
      const r = records.filter((x) => x.product_id === id).at(-1);
      // As the database returns it: jsonb reorders keys, and researched_at comes back as a timestamp.
      return r ? [normaliseStoredResearch({ ...JSON.parse(canonicalJson(r)), researched_at: r.researched_at.replace("Z", "+00:00"), answers: null }) as StoredInterestResearch] : [];
    }),
    record: async (_shop, research) => {
      const id = `r${records.length + 1}`;
      records.push({ ...JSON.parse(JSON.stringify(research)), id });
      return id;
    },
    tokens: async () => tokens,
    fetchImpl,
    now: () => new Date(clock.now),
  };
  return { ports, records };
}
const MERCHANT: InterestSearchToken = { kind: "merchant", token: "merchant-user-token-123" };
const APP: InterestSearchToken = { kind: "app", token: "1234567890|app-secret-abc" };

describe("interest research with Meta's API mocked", () => {
  it("researches each product from its own evidence, records the token used, and keeps tokens out of URLs", async () => {
    const meta = fakeMeta();
    const clock = { now: new Date("2026-11-30T09:00:00Z") };
    const { ports, records } = memoryPorts([MERCHANT, APP], meta.fetchImpl, clock);
    const results = await researchProductInterests(ports, 1, [11, 12, 13, 14], { requestedBy: "test" });

    expect(results.map((r) => [r.product_id, r.reason, r.presentation.status])).toEqual([
      [11, "missing", "verified"], [12, "missing", "verified"], [13, "not_researched", "not_researched"], [14, "not_researched", "not_researched"]]);
    const board = results[0].presentation;
    expect(board.interests.map((i) => [i.meta_id, i.display_name, i.found_by])).toEqual([
      ["6003071930229", "Snowboard", "search"], ["6003512053894", "Snowboarding", "suggestion"], ["6003136448208", "Backcountry snowboarding", "suggestion"]]);
    for (const i of board.interests) expect(i).toMatchObject({ api_version: "v25.0", verified_at: "2026-11-30T09:00:00.000Z" });
    expect(board).toMatchObject({ framing: "advantage_plus_suggestions", not_found: ["Mountain Snowboard"], token_kind: "merchant" });
    // The ski wax: "Ski wax" verified; "Wax" found only as a chemical compound, so rejected and shown apart; "accessories" unknown to Meta.
    expect(results[1].presentation).toMatchObject({ status: "verified", not_found: ["accessories"],
      rejected: [{ term: "Wax", name: "Wax (chemical compound)", reason: "not a product interest (chemical compound)" }] });
    expect(results[1].presentation.interests.map((i) => i.display_name)).toEqual(["Ski wax"]);
    expect(JSON.stringify(results)).not.toMatch(/online shopping/i);

    expect(records.map((r) => [r.product_id, r.token_kind, r.status, r.api_version])).toEqual([[11, "merchant", "complete", "v25.0"], [12, "merchant", "complete", "v25.0"]]);
    expect(meta.calls.every((c) => c.auth === `Bearer ${MERCHANT.token}`)).toBe(true);
    expect(meta.calls.every((c) => c.url.href.startsWith(`${META_GRAPH_BASE}/search?type=adinterest`))).toBe(true);
    expect(meta.calls.some((c) => c.url.href.includes("token") || c.url.href.includes("merchant-user"))).toBe(false);
  });

  it("reuses research within 30 days without asking Meta, and verifies it again after 30 days", async () => {
    const meta = fakeMeta();
    const clock = { now: new Date("2026-11-30T09:00:00Z") };
    const { ports, records } = memoryPorts([APP], meta.fetchImpl, clock);
    await researchProductInterests(ports, 1, [11], { requestedBy: "test" });
    const asked = meta.calls.length;

    clock.now = new Date("2026-12-29T09:00:00Z");
    const reused = await researchProductInterests(ports, 1, [11], { requestedBy: "test" });
    expect(reused[0]).toMatchObject({ reused: true, reason: "fresh", research_id: "r1", presentation: { status: "verified" } });
    expect(meta.calls.length).toBe(asked);

    clock.now = new Date("2026-12-30T09:00:01Z");
    const again = await researchProductInterests(ports, 1, [11], { requestedBy: "test" });
    expect(again[0]).toMatchObject({ reused: false, reason: "stale", research_id: "r2", presentation: { status: "verified" } });
    expect(meta.calls.length).toBe(asked * 2);
    expect(again[0].presentation.interests.every((i) => i.verified_at === "2026-12-30T09:00:01.000Z")).toBe(true);
    expect(records).toHaveLength(2);
  });

  it("falls back to the app token when Meta refuses the merchant's, and records the app token", async () => {
    const meta = fakeMeta({ refuse: [MERCHANT.token] });
    const { ports, records } = memoryPorts([MERCHANT, APP], meta.fetchImpl, { now: new Date("2026-11-30T09:00:00Z") });
    const results = await researchProductInterests(ports, 1, [11, 12], { requestedBy: "test" });
    expect(results.map((r) => r.presentation.status)).toEqual(["verified", "verified"]);
    expect(records.map((r) => r.token_kind)).toEqual(["app", "app"]);
    expect(records.every((r) => r.answers.every((a) => a.ok))).toBe(true);
    expect(meta.calls.filter((c) => c.auth === `Bearer ${MERCHANT.token}`)).toHaveLength(2);   // refused once (both seeds), then not used again
  });

  it("shows no interest and records nothing when no token is available or Meta does not answer", async () => {
    const none = memoryPorts([], fakeMeta().fetchImpl, { now: new Date("2026-11-30T09:00:00Z") });
    const unavailable = await researchProductInterests(none.ports, 1, [11], { requestedBy: "test" });
    expect(unavailable[0].presentation).toMatchObject({ status: "unavailable", interests: [] });
    expect(unavailable[0].presentation.explanation).toMatch(/no Meta connection and no app credentials/);
    expect(none.records).toHaveLength(0);

    const down = memoryPorts([APP], fakeMeta({ status: 500 }).fetchImpl, { now: new Date("2026-11-30T09:00:00Z") });
    const failed = await researchProductInterests(down.ports, 1, [11], { requestedBy: "test" });
    expect(failed[0].presentation).toMatchObject({ status: "unavailable", interests: [], not_found: [] });
    expect(down.records).toHaveLength(0);
  });

  it("asks Meta once for a term several products share", async () => {
    const meta = fakeMeta();
    const twins: InterestEvidence = { store_median_price: null, products: [11, 21].map((id) => product({ product_id: id, title: "Snowboards", product_type: "Snowboards" })) };
    const { ports } = memoryPorts([APP], meta.fetchImpl, { now: new Date("2026-11-30T09:00:00Z") }, twins);
    await researchProductInterests(ports, 1, [11, 21], { requestedBy: "test" });
    expect(meta.calls.filter((c) => c.url.searchParams.get("q") === "Snowboards")).toHaveLength(1);
  });

  it("recomputes every recorded run exactly from its stored answers, with Meta unreachable", async () => {
    const { ports, records } = memoryPorts([APP], fakeMeta().fetchImpl, { now: new Date("2026-11-30T09:00:00Z") });
    await researchProductInterests(ports, 1, [11, 12], { requestedBy: "test" });
    const realFetch = globalThis.fetch;
    globalThis.fetch = (() => { throw new Error("Meta must not be called"); }) as typeof fetch;
    try {
      for (const r of records) expect(recomputesExactly(JSON.parse(canonicalJson(r)))).toBe(true);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("the Meta client", () => {
  it("builds both searches from the one API version, with the token only in the header", async () => {
    expect(metaInterestUrl({ kind: "search", q: "Ski wax" })).toBe(`${META_GRAPH_BASE}/search?type=adinterest&q=Ski+wax&limit=10`);
    expect(metaInterestUrl({ kind: "suggestion", interest_list: ["Snowboard"] }))
      .toBe(`${META_GRAPH_BASE}/search?type=adinterestsuggestion&interest_list=%5B%22Snowboard%22%5D&limit=10`);
    const meta = fakeMeta();
    const a = await metaInterestAsker("secret-token", { fetchImpl: meta.fetchImpl, now: () => new Date("2026-11-30T09:00:00Z") })({ kind: "search", q: "Ski wax" });
    expect(a).toMatchObject({ ok: true, http_status: 200, api_version: "v25.0", answered_at: "2026-11-30T09:00:00.000Z", error: null,
      data: [{ id: "6003000000001", name: "Ski wax", topic: "Hobbies and activities", audience_size_lower_bound: 450_000, disambiguation_category: null }] });
    expect(meta.calls[0].auth).toBe("Bearer secret-token");
  });

  it("returns Meta's error, or a network failure, as an answer rather than throwing", async () => {
    const refused = await metaInterestAsker("t", { fetchImpl: fakeMeta({ refuse: ["t"] }).fetchImpl })({ kind: "search", q: "x" });
    expect(refused).toMatchObject({ ok: false, http_status: 400, data: [], error: { code: 190, type: "OAuthException" } });
    const offline = await metaInterestAsker("t", { fetchImpl: (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch })({ kind: "search", q: "x" });
    expect(offline).toMatchObject({ ok: false, http_status: null, error: { code: null, type: "network", message: "fetch failed" } });
  });

  it("keeps only interests with an ID and a name, bounded", () => {
    expect(normaliseMetaInterest({ id: 6003071930229, name: "Snowboard", audience_size: 12, path: ["Interests", 4, "Snowboard"] }))
      .toEqual({ id: "6003071930229", name: "Snowboard", path: ["Interests", "Snowboard"], topic: null, disambiguation_category: null,
        audience_size_lower_bound: null, audience_size_upper_bound: null, audience_size: 12 });
    expect(normaliseMetaInterest({ id: "abc", name: "x" })).toBeNull();
    expect(normaliseMetaInterest({ id: "1", name: "" })).toBeNull();
  });
});
