import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { META_API_VERSION } from "@/lib/meta-api";
import { assessmentRecomputes, guidanceAllowed } from "./assessment";

/**
 * Live check (Phase 5, task 8): product assessments on a staging store's real products, after a recorded economics run.
 * This is also readiness's live check (task 6). Meta's interest search is read only; nothing is published, created or
 * spent. The economics run and the assessments are recorded in the staging database. Requires LIVE_SHOP_DOMAIN; LIVE_OUT
 * writes a summary. Takes one active product per product type (at most 12), so the products' evidence varies.
 */
const STAGING_REF = "eraycbxedmufsdvhtrvk";

describe("live product assessment", () => {
  it("assesses real products under the recorded verdict, with readiness evidence, guidance only for GO and PILOT, and exact recomputation", async () => {
    const domain = process.env.LIVE_SHOP_DOMAIN;
    if (!domain) throw new Error("LIVE_SHOP_DOMAIN is required");
    if (!(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").includes(STAGING_REF)) throw new Error("Refusing: not the staging database");
    const { supabaseAdmin } = await import("@/platform/supabase");
    const { runAndRecordEconomics } = await import("@/modules/economics/service");
    const { assessAndRecordProduct } = await import("./assessment-service");
    const repo = await import("./repository");
    const { data: shop } = await supabaseAdmin.from("shops").select("shop_key").eq("myshopify_domain", domain).maybeSingle();
    if (!shop) throw new Error("shop not found");
    const key = Number(shop.shop_key);
    const { data: products } = await supabaseAdmin.from("products").select("shopify_id, title, product_type").eq("shop_key", key).eq("status", "active")
      .order("shopify_id").limit(200);
    const byType = new Map<string, { id: number; title: string }>();
    for (const p of products ?? []) {
      if (!byType.has(String(p.product_type ?? ""))) byType.set(String(p.product_type ?? ""), { id: Number(p.shopify_id), title: String(p.title) });
    }
    const chosen = [...byType.values()].slice(0, 12);

    const { runId, result } = await runAndRecordEconomics({ shopKey: key, productIds: chosen.map((p) => p.id), trigger: "check", requestedBy: "phase5-task8-live" });
    const rows = [];
    for (const product of chosen) {
      const recorded = result.recommendations.find((r) => r.product_id === product.id)?.output;
      if (!recorded) continue;
      const { id, assessment } = await assessAndRecordProduct({ shopKey: key, shopDomain: domain, productId: product.id, economicsRunId: runId,
        requestedBy: "phase5-task8-live" });
      expect(assessment.verdict).toBe(recorded.verdict);
      expect(assessment.economics_run_id).toBe(runId);
      expect(assessment.guidance.given).toBe(guidanceAllowed(recorded.verdict));
      if (!assessment.guidance.given) expect(assessment.readiness.status).toBe("NOT_READY");
      expect(assessment.readiness.holds_budget).toBe(assessment.readiness.status === "NOT_READY");
      expect(assessment.readiness.checks.length).toBe(9);
      for (const c of assessment.readiness.checks) expect(c.evidence.length).toBeGreaterThan(0);
      for (const i of assessment.guidance.interests?.interests ?? []) {
        expect(i.meta_id).toMatch(/^\d+$/);
        expect(i.api_version).toBe(META_API_VERSION);
        expect(Date.parse(i.verified_at)).toBeGreaterThan(0);
      }
      const stored = await repo.storedProductAssessment(key, id);
      expect(stored).not.toBeNull();
      expect(assessmentRecomputes(stored!)).toBe(true);
      rows.push({
        product: product.title, verdict: assessment.verdict, readiness: assessment.readiness.status, holds_budget: assessment.readiness.holds_budget,
        open_checks: assessment.readiness.checks.filter((c) => c.status !== "pass").map((c) => `${c.label}: ${c.status}${c.blocking ? " (blocking)" : ""}`),
        market: assessment.market?.status ?? null,
        guidance: assessment.guidance.given ? {
          geography: assessment.guidance.geography ? `${assessment.guidance.geography.scope} scope, ${assessment.guidance.geography.scope_orders} orders: `
            + (assessment.guidance.geography.cities.map((c) => `${c.name} (${c.orders})`).join(", ") || "no listed place") : null,
          channels: assessment.guidance.channels?.status ?? null,
          interests: assessment.guidance.interests ? `${assessment.guidance.interests.status}: ${assessment.guidance.interests.interests.map((i) => i.display_name).join(", ")}` : null,
        } : assessment.guidance.reason,
        recomputes: true,
      });
    }
    expect(rows.length).toBeGreaterThan(0);
    const summary = { domain, run_id: runId, as_of: new Date().toISOString(), products: rows.length,
      verdicts: rows.reduce((acc: Record<string, number>, r) => ({ ...acc, [r.verdict]: (acc[r.verdict] ?? 0) + 1 }), {}),
      readiness: rows.reduce((acc: Record<string, number>, r) => ({ ...acc, [r.readiness]: (acc[r.readiness] ?? 0) + 1 }), {}), rows };
    if (process.env.LIVE_OUT) writeFileSync(process.env.LIVE_OUT, JSON.stringify(summary, null, 2));
  }, 300_000);
});
