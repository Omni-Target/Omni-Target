import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { AiInsights, GeneratedCopy, StoreInsights } from "@/components/campaigns/types";
import { buildBriefPdfPayload } from "@/lib/campaigns/brief";
import { buildBriefHTML } from "@/lib/brief-html-template";
import { fullBriefOf, fullBriefText } from "@/lib/full-brief";
import { budgetHeld } from "@/lib/brief-assessment";
import { formatAmount } from "@/lib/brief-economics";
import { META_API_VERSION } from "@/lib/meta-api";
import { assessmentRecomputes, guidanceAllowed } from "./assessment";
import { GEOGRAPHY_RULES } from "./geography";
import { INTEREST_RULES } from "./interests";
import { toBriefAssessment } from "./snapshot";

/**
 * Phase 5 verification (task 9) on a staging store's real products, against every acceptance criterion
 * (architecture/phase-5-intelligence.md), with a before-and-after comparison. Meta's interest search is read only; nothing
 * is published, created or spent. Records two economics runs (the home country, and a country the shop does not serve)
 * and the products' assessments. Requires LIVE_SHOP_DOMAIN; LIVE_FOREIGN_COUNTRY (default GH) names the unserved country;
 * LIVE_OUT writes the summary the completion report quotes.
 *
 * "Before" is production's behaviour (main@ad56bfc): no serviceability reached the engine, briefs listed the store's top
 * cities for every product, the store snapshot gave the channel, interests came from production's resolver (frozen in
 * test/legacy, run here without the AI's candidates) and no readiness held an amount.
 */
const STAGING_REF = "eraycbxedmufsdvhtrvk";
const AI_SENTINELS = ["AI-CITY-SENTINEL", "AI-INTEREST-SENTINEL"];

describe("Phase 5 verification", () => {
  it("meets every acceptance criterion on the store's real products, and compares them with production's behaviour", async () => {
    const domain = process.env.LIVE_SHOP_DOMAIN;
    if (!domain) throw new Error("LIVE_SHOP_DOMAIN is required");
    if (!(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").includes(STAGING_REF)) throw new Error("Refusing: not the staging database");
    const foreign = (process.env.LIVE_FOREIGN_COUNTRY ?? "GH").toUpperCase();
    const { supabaseAdmin } = await import("@/platform/supabase");
    const { runAndRecordEconomics } = await import("@/modules/economics/service");
    const { toBriefEconomics } = await import("@/modules/economics/snapshot");
    const { readShopInsights } = await import("@/modules/insights/repository");
    const { assessAndRecordProduct } = await import("./assessment-service");
    const repo = await import("./repository");
    const legacy = await import("../../../test/legacy/meta-interest-resolver");

    const { data: shop } = await supabaseAdmin.from("shops").select("shop_key").eq("myshopify_domain", domain).maybeSingle();
    if (!shop) throw new Error("shop not found");
    const key = Number(shop.shop_key);
    const { data: products } = await supabaseAdmin.from("products").select("shopify_id, title, product_type, tags").eq("shop_key", key).eq("status", "active")
      .order("shopify_id").limit(200);
    const byType = new Map<string, { id: number; title: string; type: string | null; tags: string[] }>();
    for (const p of products ?? []) {
      if (!byType.has(String(p.product_type ?? ""))) {
        byType.set(String(p.product_type ?? ""), { id: Number(p.shopify_id), title: String(p.title), type: p.product_type ?? null, tags: (p.tags ?? []) as string[] });
      }
    }
    const chosen = [...byType.values()].slice(0, 12);
    const ids = chosen.map((p) => p.id);
    const snapshot = (await readShopInsights(key))?.data ?? null;
    const context = (await repo.shopAssessmentContext(key)).context;

    // Criterion: TARGET_MARKET_NOT_SERVICED fires for a target with no active market or shipping, never on unknown data.
    const home = await runAndRecordEconomics({ shopKey: key, productIds: ids, trigger: "check", requestedBy: "phase5-task9-live" });
    const away = await runAndRecordEconomics({ shopKey: key, productIds: ids, trigger: "check", requestedBy: "phase5-task9-live", targetCountry: foreign });
    const appToken = process.env.META_APP_ID && process.env.META_APP_SECRET ? `${process.env.META_APP_ID}|${process.env.META_APP_SECRET}` : null;
    const copy: GeneratedCopy = { headline: "Headline", primaryText: "Primary text.", description: "Description.", cta: "Shop Now", copywriterNote: "" };
    const aiInsights = {
      advantage_plus_guidance: { campaign_type: "Manual Sales with Advantage+ Audience", optimization_event: "Purchase", optimization_reasoning: "Purchase.",
        seed_audience_suggestions: { age_min: 25, age_max: 44, gender: "All", demographic_justification: "Broad.", seed_interests: [AI_SENTINELS[1]] } },
      targeting: { locations: [{ name: AI_SENTINELS[0] }], international_locations: [{ name: AI_SENTINELS[0], market_type: "international" }],
        age_min: 25, age_max: 44, gender: "All", interests: [AI_SENTINELS[1]] },
      budget: { currency: snapshot?.store.currency ?? "USD", reasoning: "", ad_sets: 1, optimization_event: { event: "Purchase", reasoning: "" }, strategies: [] },
      timing: { peak_days: [], launch_recommendation: "", reasoning: "" }, creative_hooks: [],
    } as unknown as AiInsights;

    const rows = [];
    let leaks = 0;
    let heldLeaks = 0;
    for (const product of chosen) {
      const rec = home.result.recommendations.find((r) => r.product_id === product.id)?.output;
      const foreignRec = away.result.recommendations.find((r) => r.product_id === product.id)?.output;
      if (!rec || !foreignRec) continue;
      // The foreign run differs only by the target's serviceability: not serviced blocks GO and PILOT; nothing else moves.
      if (foreignRec.market?.status === "not_serviced" && (rec.verdict === "GO" || rec.verdict === "PILOT")) {
        expect(foreignRec.verdict).toBe("BLOCKED");
        expect(foreignRec.reasons).toContain("TARGET_MARKET_NOT_SERVICED");
        expect(foreignRec.budget.test_budget ?? 0).toBe(0);
      } else {
        expect(foreignRec.verdict).toBe(rec.verdict);
      }

      // Criteria: assessments quote the verdict, give guidance only to products that may be advertised, hold only when NOT_READY, recompute.
      const { id, assessment } = await assessAndRecordProduct({ shopKey: key, shopDomain: domain, productId: product.id, economicsRunId: home.runId,
        requestedBy: "phase5-task9-live" });
      expect(assessment.verdict).toBe(rec.verdict);
      expect(assessment.guidance.given).toBe(guidanceAllowed(rec));
      expect(assessment.readiness.holds_budget).toBe(assessment.readiness.status === "NOT_READY");
      if (!guidanceAllowed(rec)) expect(assessment.readiness.status).toBe("NOT_READY");
      const stored = await repo.storedProductAssessment(key, id);
      expect(assessmentRecomputes(stored!)).toBe(true);
      // Criteria: every interest verified by Meta with its ID and time; every location located, scoped and above the thresholds.
      for (const i of assessment.guidance.interests?.interests ?? []) {
        expect(i.meta_id).toMatch(/^\d+$/);
        expect(i.api_version).toBe(META_API_VERSION);
        expect(Date.now() - Date.parse(i.verified_at)).toBeLessThan(INTEREST_RULES.reverifyAfterDays * 86_400_000);
        expect(i.audience_lower).toBeGreaterThanOrEqual(INTEREST_RULES.minAudienceLowerBound);
      }
      const geo = assessment.guidance.geography;
      for (const place of [...(geo?.regions ?? []), ...(geo?.cities ?? [])]) {
        expect(place.country).toBe(geo!.target_country);
        expect(place.orders).toBeGreaterThanOrEqual(GEOGRAPHY_RULES.locationMinOrders);
        expect(place.share).toBeGreaterThanOrEqual(GEOGRAPHY_RULES.locationMinShare);
      }
      for (const c of geo?.cross_border ?? []) {
        expect(c.orders).toBeGreaterThanOrEqual(GEOGRAPHY_RULES.crossBorderMinOrders);
        expect(c.recommended).toBe(c.serviceability === "serviced");
      }

      // Criterion: no brief location or interest comes from the AI, and a held product shows no amount, on every surface.
      const brief = toBriefAssessment(assessment, id);
      const economics = toBriefEconomics(rec, { runId: home.runId, policyVersion: home.policyVersion, computedAt: new Date().toISOString() });
      const common = { generatedCopy: copy, selectedCta: "Shop Now", aiInsights, storeInsights: snapshot as unknown as StoreInsights, goal: "Drive Website Sales",
        selectedStrategyIndex: 1, selectedDuration: 14, economics, assessment: brief };
      const payload = buildBriefPdfPayload({ ...common, brandName: "Brand", productName: product.title, gatewayInsight: null, isNewLaunch: false });
      const text = fullBriefText(fullBriefOf(payload)), html = await buildBriefHTML(payload);
      for (const sentinel of AI_SENTINELS) if (text.includes(sentinel) || html.includes(sentinel)) leaks += 1;
      const amount = economics.budget?.status === "recommended" && economics.budget.test_budget ? formatAmount(economics.budget.test_budget, economics.currency!) : null;
      if (budgetHeld(brief) && amount && (text.includes(amount) || html.includes(amount))) heldLeaks += 1;

      // Before: production's resolver on the same product, without the AI's candidates (the AI was told to add "Online shopping").
      const legacyInput = { candidateInterests: [], productTitle: product.title, productType: product.type ?? undefined, tags: product.tags, gender: "All" as const,
        productPrice: undefined, storeAov: snapshot?.orders.average_order_value || undefined, accessToken: appToken };
      const legacySeeds = legacy.buildMetaInterestSearchSeeds(legacyInput);
      const legacyInterests = await legacy.resolveVerifiedMetaInterests(legacyInput);
      const unverifiedFallback = JSON.stringify(legacyInterests) === JSON.stringify(legacySeeds.slice(0, 5));
      const snapProduct = snapshot?.products.find((p) => String(p.id) === String(product.id));

      rows.push({
        product: product.title, product_type: product.type, verdict: rec.verdict,
        market: { before: `${rec.verdict}${amount ? `, ${amount}` : ""}: no serviceability check reached the engine`,
          after: { country: foreign, status: foreignRec.market?.status ?? null, verdict: foreignRec.verdict, reasons: foreignRec.reasons.filter((r) => r.startsWith("TARGET")) } },
        readiness: { before: "none: any amount the economics allowed was shown", after: assessment.readiness.status, held: assessment.readiness.holds_budget,
          blocking: assessment.readiness.checks.filter((c) => c.blocking).map((c) => c.label), amount_before: amount, amount_after: budgetHeld(brief) ? "Held" : amount },
        locations: {
          before: (snapshot?.orders.top_locations ?? []).slice(0, 5).map((l) => `${l.city} (${l.percentage}%)`).join(", ") || "none",
          after: !assessment.guidance.given ? assessment.guidance.reason
            : geo ? `${geo.scope} scope, ${geo.scope_orders} orders: ${(geo.cities.length ? geo.cities : geo.regions).map((c) => `${c.name} (${c.orders})`).join(", ") || "no place above the thresholds"}`
              + (geo.cross_border.length ? `; abroad: ${geo.cross_border.map((c) => `${c.country} ${c.orders} (${c.recommended ? "recommended" : c.serviceability ?? "unknown"})`).join(", ")}` : "")
            : "not assessed",
        },
        channel: { before: snapProduct?.top_acquisition_channel ?? snapshot?.orders.acquisition_channels?.[0]?.channel ?? "none",
          after: assessment.guidance.channels ? `${assessment.guidance.channels.status}: ${assessment.guidance.channels.explanation}` : "not given (verdict)" },
        interests: {
          before: legacyInterests, before_unverified: unverifiedFallback, before_seeds: legacySeeds,
          after: assessment.guidance.interests ? assessment.guidance.interests.interests.map((i) => `${i.display_name} [${i.meta_id}]`) : [],
          after_status: assessment.guidance.interests?.status ?? "not given (verdict)",
          after_not_found: assessment.guidance.interests?.not_found ?? [],
        },
        recomputes: true,
      });
    }
    expect(rows.length).toBeGreaterThan(0);
    expect(leaks).toBe(0);
    expect(heldLeaks).toBe(0);
    const summary = {
      domain, as_of: new Date().toISOString(), home_run: home.runId, foreign_run: away.runId, foreign_country: foreign,
      shop_country: context?.shop_country ?? null, products: rows.length,
      verdicts: rows.reduce((acc: Record<string, number>, r) => ({ ...acc, [r.verdict]: (acc[r.verdict] ?? 0) + 1 }), {}),
      blocked_abroad: rows.filter((r) => r.market.after.reasons.length > 0).length,
      held: rows.filter((r) => r.readiness.held && (r.verdict === "GO" || r.verdict === "PILOT")).length,
      render_checks: { products: rows.length, ai_sentinel_leaks: leaks, held_amount_leaks: heldLeaks },
      before_unverified_interest_products: rows.filter((r) => r.interests.before_unverified).length,
      before_online_shopping_products: rows.filter((r) => r.interests.before.some((i: string) => /online shopping/i.test(i))).length,
      rows,
    };
    if (process.env.LIVE_OUT) writeFileSync(process.env.LIVE_OUT, JSON.stringify(summary, null, 2));
  }, 600_000);
});
