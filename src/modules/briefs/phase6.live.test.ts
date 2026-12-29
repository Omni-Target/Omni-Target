import { writeFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { ModelRequestBody } from "@/platform/ai/client";
import type { EvidencePackage, Fact } from "./evidence-package/types";

/**
 * Phase 6 verification (task 12) on a staging shop's real products and its saved briefs, against the phase's acceptance
 * criteria (architecture/phase-6-ai-reliability.md). It only reads. No model is called: the client below keeps the request
 * and fails, and nothing is recorded. Requires LIVE_SHOP_DOMAIN and LIVE_OTHER_SHOP_DOMAIN, the other staging shop, whose
 * products this shop's workspace must not see. LIVE_OUT writes the summary the completion report quotes (no product text).
 */
const sent = vi.hoisted(() => [] as unknown[]);
vi.mock("@/platform/ai/client", async (original) => ({
  ...(await original<typeof import("@/platform/ai/client")>()),
  getModelClient: () => ({ messages: { create: async (body: unknown) => { sent.push(body); throw new Error("this check calls no model"); } } }),
}));
vi.mock("@/platform/ai/records", () => ({ insertAttempt: async () => null, settleAttempt: async () => undefined }));

const STAGING_REF = "eraycbxedmufsdvhtrvk";
const EM_DASH = /[—―]/;
/** Tasks 7 and 8 were not built: nothing a merchant reads may offer them. */
const NOT_BUILT = /\battest|\binvit(?:e|ation)\b|\bupload (?:a|your|the) (?:document|certificate|proof)|\bcannot (?:take|accept)\b[^.]*\byet\b/i;
const textOf = (content: ModelRequestBody["system"] | ModelRequestBody["messages"][number]["content"]) =>
  (typeof content === "string" ? content : content.map((block) => (block.type === "text" ? block.text : "")).join("\n"));
const escaped = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

describe("Phase 6 verification", () => {
  it("meets the acceptance criteria on the shop's real products and saved briefs", async () => {
    const domain = process.env.LIVE_SHOP_DOMAIN, otherDomain = process.env.LIVE_OTHER_SHOP_DOMAIN;
    if (!domain || !otherDomain || domain === otherDomain) throw new Error("LIVE_SHOP_DOMAIN and LIVE_OTHER_SHOP_DOMAIN are required");
    if (!(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").includes(STAGING_REF)) throw new Error("Refusing: not the staging database");
    const { supabaseAdmin } = await import("@/platform/supabase");
    const { readShopInsights } = await import("@/modules/insights/repository");
    const { loadEvidenceSource, loadStoredEvidencePackage } = await import("./evidence-package/repository");
    const { buildEvidencePackage, parseStoredPackage, sealEvidencePackage } = await import("./evidence-package/build");
    const { sha256Hex } = await import("./evidence-package/canonical");
    const { claimEvidenceFromPackage, isOpenOffer } = await import("./evidence-package/claim-evidence");
    const { eligibleCtas } = await import("./evidence-package/cta-eligibility");
    const { targetingInputsFromPackage } = await import("./evidence-package/targeting");
    const { packagePerformanceMetrics } = await import("./evidence-package/performance-metrics");
    const { copyPromptInputFromPackage, renderCopyPrompt } = await import("./evidence-package/prompt");
    const { revalidate } = await import("./evidence-package/revalidate");
    const { briefTarget, generateTargetingProfile, siblingCatalog } = await import("@/lib/insights-engine");
    const { siblingTitlesIn } = await import("@/lib/validate-brief");
    const { renderSavedBrief } = await import("./brief-renderings");
    const { savedBrief } = await import("@/lib/photo-review");
    const { META_CTA_CHECK, META_CTA_TYPES } = await import("@/modules/creative/cta");
    const { fieldLimitErrors } = await import("@/modules/creative/structure");
    const { MODEL_ROUTING_VERSION, startGenerationRun, STEP_CONFIG } = await import("@/platform/ai/gateway");

    const tenant = async (shopDomain: string) => {
      const { data: shop } = await supabaseAdmin.from("shops").select("id, shop_key").eq("myshopify_domain", shopDomain).single();
      const { data: binding } = await supabaseAdmin.from("shop_bindings").select("workspace_id").eq("shop_id", shop!.id).is("released_at", null).single();
      const { data: workspace } = await supabaseAdmin.from("workspaces").select("id, owner_clerk_user_id").eq("id", binding!.workspace_id).single();
      const { data: products } = await supabaseAdmin.from("products").select("shopify_id, product_type").eq("shop_key", shop!.shop_key).eq("status", "active").order("shopify_id").limit(200);
      const byType = new Map((products ?? []).reverse().map((p) => [String(p.product_type ?? ""), Number(p.shopify_id)]));
      return { shopKey: Number(shop!.shop_key), workspaceId: String(workspace!.id), owner: String(workspace!.owner_clerk_user_id), products: [...byType.values()].slice(0, 12) };
    };
    const [shop, other] = await Promise.all([tenant(domain), tenant(otherDomain)]);
    const insights = await readShopInsights(shop.shopKey);
    expect(insights).not.toBeNull();
    const snapshot = insights!.data;
    const versions = { copySystemPrompt: "phase6-live-check", modelRouting: MODEL_ROUTING_VERSION };
    const capturedAt = new Date().toISOString();
    const buttons: Record<string, number> = {}, provenance: Record<string, number> = {}, copyPromptNames: number[] = [];
    let siblingsChecked = 0;

    for (const id of shop.products) {
      const [source, again, elsewhere] = await Promise.all([
        loadEvidenceSource(shop.workspaceId, shop.owner, id), loadEvidenceSource(shop.workspaceId, shop.owner, id), loadEvidenceSource(other.workspaceId, shop.owner, id),
      ]);
      // Criterion 1: the product is resolved inside the actor's own workspace; from another one it does not exist.
      expect(elsewhere).toBeNull();
      // Criterion 2: the same evidence read twice, with its rows in another order, gives the same sealed package.
      const build = (from: NonNullable<typeof source>): EvidencePackage => buildEvidencePackage({ source: from, snapshot, capturedAt, merchantDescription: null, versions });
      const pkg = build(source!);
      const sealed = sealEvidencePackage(pkg, { economics: null, assessment: null });
      const rebuilt = sealEvidencePackage(build({ ...again!, variants: [...again!.variants].reverse() }), { economics: null, assessment: null });
      expect(rebuilt.sha256).toBe(sealed.sha256);
      expect(sha256Hex(sealed.canonical)).toBe(sealed.sha256);
      expect(parseStoredPackage(sealed.canonical)).toEqual(sealed.pkg);
      // Criterion 4: every fact says where it came from, and nothing is called verified.
      for (const fact of pkg.facts) provenance[fact.provenance] = (provenance[fact.provenance] ?? 0) + 1;
      expect(sealed.canonical).not.toMatch(/"provenance":"[^"]*verified/i);
      // Criterion 8: only confirmed buttons, and Get Offer only with an open offer.
      const now = new Date();
      const ctas = eligibleCtas({ pkg, source, now });
      for (const cta of ctas) { buttons[cta] = (buttons[cta] ?? 0) + 1; expect(META_CTA_CHECK.confirmed).toContain(META_CTA_TYPES[cta]); }
      if (ctas.includes("Get Offer")) expect(pkg.facts.some((fact: Fact) => isOpenOffer(fact))).toBe(true);

      // Criteria 9, 10 and 12: what each model is sent.
      const { product, snapshot: targeting } = targetingInputsFromPackage(pkg, snapshot, null);
      const siblings = pkg.code_only.sibling_titles;
      siblingsChecked = Math.max(siblingsChecked, siblings.length);
      const rules = { evidence: claimEvidenceFromPackage(pkg, source, now, { brandName: "Brand", notes: null }), target: briefTarget(product), catalog: siblingCatalog(targeting, siblings) };
      const context = { campaign: { brandName: "Brand", goal: "Drive Website Sales", audience: "", tone: "Let AI decide", notes: null }, decisions: [] };
      sent.length = 0;
      await generateTargetingProfile(targeting, 1, 0, shop.owner, product, null, startGenerationRun({ requestId: crypto.randomUUID(), workspaceId: shop.workspaceId, userId: shop.owner, budgetMs: 60_000 }), { rulesAt: () => rules, context })
        .catch(() => undefined);
      expect(sent).toHaveLength(1);
      const request = sent[0] as ModelRequestBody;
      expect(request.model).toBe(STEP_CONFIG.targeting.model);
      expect(textOf(request.system)).not.toMatch(EM_DASH);
      expect(siblingTitlesIn(textOf(request.messages[0].content), pkg.product.title, siblings)).toEqual([]);
      const copyPrompt = renderCopyPrompt(copyPromptInputFromPackage(pkg, { brandName: "Brand", audience: "", goal: "Drive Website Sales", tone: "Let AI decide", media: "none", decisions: [], nameRule: "" }, null,
        packagePerformanceMetrics({ pkg, snapshot, reference: { shopKey: shop.shopKey, computedAt: insights!.computedAt }, targeting: "generated" })));
      copyPromptNames.push(siblingTitlesIn(copyPrompt, pkg.product.title, siblings).length);
    }
    expect(shop.products.length).toBeGreaterThan(0);

    // The briefs saved since Phase 6 began, each with its package.
    const { data: rows } = await supabaseAdmin.from("campaign_brief_versions")
      .select("id, headline, primary_text, description, copywriter_note, cta, brief_data, evidence_package_sha256, campaigns!inner(product_name, brand_name, campaign_goal, product_price, cta)")
      .eq("workspace_id", shop.workspaceId).not("evidence_package_sha256", "is", null).order("created_at");
    const briefs = [];
    for (const row of rows ?? []) {
      const { ad, data } = savedBrief({}, row);
      const campaign = row.campaigns as unknown as Parameters<typeof renderSavedBrief>[1];
      const pkg = await loadStoredEvidencePackage(row.evidence_package_sha256);
      // Criteria 1 and 2: the saved package is intact and is this product's.
      const { data: stored } = await supabaseAdmin.from("brief_evidence_packages").select("canonical, workspace_id, shop_key").eq("sha256", row.evidence_package_sha256).single();
      expect(sha256Hex(stored!.canonical)).toBe(row.evidence_package_sha256);
      expect([stored!.workspace_id, Number(stored!.shop_key), String(pkg!.product.shopify_id)]).toEqual([shop.workspaceId, shop.shopKey, String(data.productShopifyId)]);
      // Criterion 3: each claim the brief recorded stands in its text and rests on a fact, or on what the merchant typed.
      const evidence = data.evidence as { mapping: Array<{ claim: string; field?: string; route?: string; fact_ids: string[] }>; claimRulesVersion?: number };
      const copy = { headline: ad.headline, primaryText: ad.primaryText, description: ad.description, cta: row.cta ?? undefined };
      if (evidence.claimRulesVersion === undefined) expect(revalidate(pkg!, copy)).toMatchObject({ errors: [], mapping: evidence.mapping });
      const facts = new Set(pkg!.facts.map((fact) => fact.id));
      const loose = evidence.mapping.filter((claim) => claim.fact_ids.length === 0 || (claim.route === "catalogue" && !claim.fact_ids.every((fact) => facts.has(fact))));
      expect(loose).toEqual([]);
      // Criterion 7: the limits, for briefs written since they were enforced.
      const limited = Boolean(data.creativeRules);
      const broken = !limited ? [] : [...fieldLimitErrors("headline", ad.headline), ...fieldLimitErrors("primaryText", ad.primaryText), ...(ad.description ? fieldLimitErrors("description", ad.description) : []),
        ...ad.hooks.flatMap((hook) => [...fieldLimitErrors("on_screen_text", hook.on_screen_text), ...fieldLimitErrors("visual_cue", hook.visual_cue)])].map((rule) => rule.id);
      // Criterion 9: no em-dash since the brand voice.
      const words = [ad.headline, ad.primaryText, ad.description, ...ad.hooks.flatMap((hook) => [hook.on_screen_text, hook.primary_text_hook])];
      if (data.brandVoice) expect(words.join("\n")).not.toMatch(EM_DASH);
      // Criteria 6 and 10: the document shows the text as saved, and offers nothing that was not built.
      const { html, text } = await renderSavedBrief(data, campaign);
      const plain = (value: string) => value.replace(/&#0?39;|&#x27;/g, "&#39;");
      for (const value of [ad.headline, ad.primaryText, ad.description].filter(Boolean)) expect(plain(html)).toContain(escaped(value));
      expect(`${html}\n${text}`).not.toMatch(NOT_BUILT);
      briefs.push({ rules: evidence.claimRulesVersion ?? "evidence-1", claims: evidence.mapping.length, hooks: ad.hooks.length, broken, em_dashes: words.filter((value) => EM_DASH.test(value)).length, voice: Boolean(data.brandVoice), gated: Boolean(data.policy) });
    }
    const summary = { domain, as_of: capturedAt, products: shop.products.length, most_siblings: siblingsChecked, buttons, provenance, copy_prompts_naming_another_product: copyPromptNames.filter((n) => n > 0).length, briefs };
    console.log(JSON.stringify(summary));
    if (process.env.LIVE_OUT) writeFileSync(process.env.LIVE_OUT, JSON.stringify(summary, null, 2));
  }, 600_000);
});
