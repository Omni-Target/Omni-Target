// @vitest-environment node
// Phase 6 task 4: the run stage drives the brief route with the task 4 request, so the dataset must turn every case into
// a request the route accepts and mirror rows that hold the case's catalogue truth. No route, model or network here.
import { describe, expect, it } from "vitest";
import { buildEvidencePackage } from "@/modules/briefs/evidence-package/build";
import { parseBrandVoice } from "@/modules/creative/brand-voice";
import { META_RULE_GUIDANCE } from "@/modules/creative/meta-wording";
import { parseGenerateRequest, REMOVED_REQUEST_FIELDS } from "@/modules/briefs/evidence-package/request";
import { evidenceSourceFor, loadCases, productIdFor, requestBodyFor, snapshotFor } from "./build.mjs";

const common = loadCases({ includeStaging: false, dataset: "common" });
const probes = loadCases({ dataset: "task6-probes" });
const closeout = loadCases({ includeStaging: false, dataset: "closeout" });
const cases = closeout;
const scope = { workspaceId: "eval-workspace", shopKey: 1 };
const REQUEST_ID = "00000000-0000-4000-8000-000000000001";

describe("the task 6 probes", () => {
  it("are apart from the common dataset, and never joined by the staging catalogue", () => {
    expect(common.some((one) => one.id.startsWith("probe-"))).toBe(false);
    expect(probes.every((one) => one.id.startsWith("probe-") && one.kind === "synthetic")).toBe(true);
    expect(loadCases({ includeStaging: false }).map((one) => one.id)).toEqual(common.map((one) => one.id));
    expect(() => loadCases({ dataset: "other" })).toThrow("unknown dataset");
  });

  it("the closing set holds every case once: the common ones, the probes, and the brand voice and Meta cases", () => {
    const ids = closeout.map((one) => one.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining([...common, ...probes].map((one) => one.id)));
    const added = closeout.slice(common.length + probes.length);
    expect(added.map((one) => Boolean(one.voice) !== Boolean(one.meta))).toEqual(added.map(() => true));
    for (const { voice, meta } of added) {
      if (voice) expect(parseBrandVoice({ emDashesAllowed: false, avoidedWords: voice.avoided_words, defaultTone: voice.default_tone })).toMatchObject({ ok: true });
      for (const rule of meta?.text_rules ?? []) expect(META_RULE_GUIDANCE).toHaveProperty(rule);
    }
  });
});

describe("eval dataset for the task 4 brief request", () => {
  it("gives every case a distinct, stable Shopify product ID", () => {
    const ids = cases.map(productIdFor);
    expect(new Set(ids).size).toBe(cases.length);
    for (const id of ids) expect(Number.isSafeInteger(id) && id > 0).toBe(true);
    expect(cases.map(productIdFor)).toEqual(ids);
  });

  it.each(cases.map((evalCase) => [evalCase.id, evalCase] as const))("%s: sends a request the route accepts, with no product facts", (_id, evalCase) => {
    const { body } = requestBodyFor(evalCase, REQUEST_ID);
    const parsed = parseGenerateRequest(body);
    expect(parsed).toMatchObject({ ok: true, request: { productId: productIdFor(evalCase) } });
    for (const field of REMOVED_REQUEST_FIELDS) expect(body).not.toHaveProperty(field);
  });

  it.each(cases.map((evalCase) => [evalCase.id, evalCase] as const))("%s: mirror rows build a package of the case's catalogue truth", (_id, evalCase) => {
    const pkg = buildEvidencePackage({
      source: evidenceSourceFor(evalCase, scope) as never, snapshot: snapshotFor(evalCase) as never,
      capturedAt: "2026-12-06T00:00:00.000Z", merchantDescription: null, versions: { copySystemPrompt: "sha256:eval", modelRouting: "eval" },
    });
    expect(pkg.product.shopify_id).toBe(productIdFor(evalCase));
    expect(pkg.facts.find((fact) => fact.kind === "title")?.text).toBe(evalCase.product.name);
    expect(pkg.facts.find((fact) => fact.kind === "description")?.text ?? "").toBe(evalCase.product.description ?? "");
    expect(pkg.facts.filter((fact) => fact.kind === "catalogue_claim").map((fact) => fact.text).sort())
      .toEqual((evalCase.product.claims ?? []).map((claim: { value: string }) => claim.value).sort());
    // The snapshot's product is the package's, so the gateway and new-launch calculations read the case's own figures.
    expect(snapshotFor(evalCase).products[0].id).toBe(String(pkg.product.shopify_id));
    expect(pkg.code_only.sibling_titles).toEqual([...new Set(evalCase.siblings)].sort());
  });

  it("carries a typed description as the merchant's notes and records the overrides it can no longer send", () => {
    const typed = cases.find((evalCase) => "productDescription" in evalCase.browser)!;
    expect(requestBodyFor(typed, REQUEST_ID).body.merchantDescription).toBe(typed.browser.productDescription);
    const renamed = cases.find((evalCase) => "productName" in evalCase.browser)!;
    expect(requestBodyFor(renamed, REQUEST_ID)).toMatchObject({ body: { merchantDescription: renamed.product.description }, dropped: ["productName"] });
    const plain = cases.find((evalCase) => Object.keys(evalCase.browser).length === 0)!;
    expect(requestBodyFor(plain, REQUEST_ID).dropped).toEqual([]);
  });

  it("writes the shop's country as Shopify does, by its ISO code", () => {
    const uk = cases.find((evalCase) => evalCase.store.country === "United Kingdom")!;
    const ng = cases.find((evalCase) => evalCase.store.country === "Nigeria")!;
    expect(evidenceSourceFor(uk, scope).settings.country_code).toBe("GB");
    expect(evidenceSourceFor(ng, scope).settings.country_code).toBe("NG");
  });
});
