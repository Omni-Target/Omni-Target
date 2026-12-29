import { describe, expect, it } from "vitest";
import { renderSavedBrief } from "@/modules/briefs/brief-renderings";
import { CLAIM_CATEGORIES } from "@/modules/creative/claim-rules";
import { parseBriefPdfParams } from "./brief-pdf-schema";
import { MAX_OMISSION_LINES, omissionLines, OMISSIONS_HEADING, wordingRefusal } from "./brief-omissions";
import { META_CHECKS_HEADING } from "./meta-confirmation";

/** What the merchant reads when a brief leaves something out (Phase 6, task 6; owner decision 2026-12-27). */
const HOOKS = [{ angle: "Problem / Friction" }, { angle: "Identity / Status" }];
const omitted = (field: string, what: string, claims: Array<[string, string]> = [], rest: Record<string, unknown> = {}) =>
  ({ field, what, ruleIds: claims.map(([, category]) => `claim_${category}`), claims: claims.map(([claim, category]) => ({ claim, category })), ...rest });
const lines = (omissions: unknown[], titleWords: unknown[] = [], name = "Oak Zip Box") => omissionLines({ corrections: { corrected: [], omitted: omissions, titleWords } }, name, HOOKS);
const ORGANIC = { claim: "Organic", category: "environmental" };

describe("what a brief left out, in the merchant's words", () => {
  it("is nothing when nothing was left out: a corrected field, a brief from before the record, or one it cannot read", () => {
    expect(omissionLines({ corrections: { corrected: [{ field: "headline", ruleIds: ["claim_price"] }], omitted: [], titleWords: [] } }, "Oak Zip Box", HOOKS)).toEqual([]);
    for (const saved of [null, undefined, {}, { corrections: null }, { corrections: "none" }, { corrections: { omitted: [null, 7, {}, { field: "cta", what: "field" }, { field: "constructor" }] } }]) {
      expect(omissionLines(saved, "Oak Zip Box", HOOKS)).toEqual([]);
    }
  });

  it("names the claim, the text it was in, and why", () => {
    expect(lines([omitted("primaryText", "sentences", [["waterproof", "durability"]]), omitted("description", "field", [["Made in Portugal", "origin"]])])).toEqual([
      "“waterproof” in the primary text. We could not match this to your product details or notes.",
      "The description, which said “Made in Portugal”. This is used only when your product details in Shopify say exactly this. Add it there, then create a new brief.",
    ]);
    expect(lines([omitted("headline", "replaced_by_title", [["$20", "price"]]), omitted("copywriterNote", "field", [["€20", "price"]])])).toEqual([
      "“$20” in the headline (your product's name is the headline) and the note on this approach, which said “€20”. Prices can change after an ad goes live, so the text does not give one.",
    ]);
  });

  it("says that a hook is missing, and which hook changed, by the number the brief shows", () => {
    expect(lines([omitted("hook_1", "hook", [["best seller", "demand"]], { angle: "Material / Craftsmanship" }), omitted("hook_3.visual_cue", "sentences", [["BPA-free", "safety"]], { angle: "Identity / Status" })])).toEqual([
      "One creative hook, which said “best seller”. Ads from Omnitarget do not mention popularity, scarcity or customer opinions.",
      "“BPA-free” in the visual direction of hook 2. An ad needs a supporting document to say this, and Omnitarget does not collect documents.",
    ]);
    const repeated = (field: string) => ({ field, what: "hook", ruleIds: ["hook_repeated"], claims: [] });
    expect(lines([repeated("hook_2"), repeated("hook_3")])).toEqual(["Two creative hooks. It repeated another hook."]);
  });

  it("explains once that the product's name can hold a word that the ad leaves out", () => {
    const line = "Your product's name includes “Organic”. An ad needs a supporting document to say this, and Omnitarget does not collect documents. The ad describes the product without it. The name in your store has not changed.";
    const inBrief = [omitted("primaryText", "title_words", [["organic", "environmental"]]), omitted("description", "sentences", [["organic", "environmental"]])];
    expect(lines(inBrief, [ORGANIC], "Organic Cotton Tee")).toEqual([line]);
    // The model left it out by itself: the merchant still reads why.
    expect(lines([], [ORGANIC], "Organic Cotton Tee")).toEqual([line]);
    expect(lines([omitted("headline", "replaced_by_neutral", [["Organic", "environmental"]])], [ORGANIC], "Organic Cotton Tee")[0]).toContain("The ad describes the product without it, in the headline too.");
    // A field that went whole because of the word is still named, and so is another claim.
    expect(lines([omitted("description", "field", [["organic", "environmental"], ["softest", "unclassified"]])], [ORGANIC], "Organic Cotton Tee").slice(1)).toEqual([
      "The description, which said “organic”. An ad needs a supporting document to say this, and Omnitarget does not collect documents.",
      "The description, which said “softest”. Ads from Omnitarget do not claim proof, or to be the best.",
    ]);
  });

  it("has a reason for every kind of claim, with no rule name, and never calls the merchant's statement wrong", () => {
    for (const category of Object.keys(CLAIM_CATEGORIES)) {
      const [line] = lines([omitted("primaryText", "sentences", [["these words", category]])]);
      expect(line, category).toMatch(/^“these words” in the primary text\. [A-Z].+\.$/);
      expect(line).not.toMatch(/claim_|_|\bD8\b|regex|pattern|rule|policy engine|validator|false|untrue|incorrect|wrong|misleading|lie/i);
    }
    for (const id of ["copy_wording", "hook_repeated", "copy_text_missing", "hook_text_missing", "headline_words", "anything_else"]) {
      expect(lines([{ field: "primaryText", what: "sentences", ruleIds: [id], claims: [] }])[0]).not.toMatch(/_|rule/);
    }
  });

  it("says when it was one of Meta's rules, without its code (OT-ONEOFF-01)", () => {
    const [line] = lines([{ field: "primaryText", what: "sentences", ruleIds: ["meta_no_weapon_offered"], claims: [] }]);
    expect(line).toContain("Meta's rules for this product do not allow the wording.");
    expect(line).not.toContain("_");
  });

  it("shows, for hooks written again later, only what was left out of those", () => {
    const saved = {
      corrections: { corrected: [], titleWords: [], omitted: [omitted("hook_1", "hook", [["best seller", "demand"]]), omitted("primaryText", "sentences", [["$20", "price"]])] },
      recovered_creative_hooks: HOOKS, recovered_hooks_evidence: { omitted: [omitted("hook_3", "hook", [["organic", "environmental"]])] },
    };
    expect(omissionLines(saved, "Oak Zip Box", HOOKS)).toEqual([expect.stringContaining("“$20” in the primary text."), expect.stringContaining("One creative hook, which said “organic”.")]);
  });

  it("stays within what the PDF accepts, whatever the record holds", () => {
    const many = Array.from({ length: 60 }, (_, i) => omitted("primaryText", "sentences", [[`${i} ${"long ".repeat(40)}`, Object.keys(CLAIM_CATEGORIES)[i % 19]]]));
    const all = lines(many);
    expect(all.length).toBeLessThanOrEqual(MAX_OMISSION_LINES);
    expect(parseBriefPdfParams({ brandName: "K", productName: "T", campaignGoal: "G", copy: { headline: "", primaryText: "", description: "", cta: "", copywriterNote: null }, budget: {}, timing: {}, warnings: [], generatedAt: "", leftOut: all })).toMatchObject({ ok: true });
  });
});

describe("the brief page, the copied text and the PDF show the same notice", () => {
  const brief = (corrections: unknown) => ({
    productName: "Organic Cotton Tee", brandName: "Kasa", goal: "Drive Website Sales", corrections,
    generatedCopy: { headline: "Cotton Tee", primaryText: "A soft tee. Cut wide.", description: "", cta: "SHOP_NOW", copywriterNote: null },
    aiInsights: { creative_hooks_status: "generated", creative_hooks: [{ angle: "Identity / Status", visual_cue: "The tee in daylight.", on_screen_text: "Cut wide.", primary_text_hook: "Wear it loose." }] },
  });
  const decoded = (html: string) => html.replaceAll("&#x27;", "'").replaceAll("&#39;", "'").replaceAll("&quot;", '"').replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">");

  it("a claim, a sentence, a hook and a word of the name", async () => {
    const corrections = { corrected: [], titleWords: [ORGANIC], omitted: [
      omitted("headline", "replaced_by_neutral", [["Organic", "environmental"]]), omitted("primaryText", "sentences", [["<b>best</b>", "unclassified"]]), omitted("hook_2", "hook", [["selling fast", "demand"]]),
    ] };
    const expected = omissionLines({ corrections }, "Organic Cotton Tee", brief(corrections).aiInsights.creative_hooks);
    expect(expected).toHaveLength(3);
    const { markup, html, text, payload } = await renderSavedBrief(brief(corrections), {});
    expect(payload.leftOut).toEqual(expected);
    expect(markup).toContain(OMISSIONS_HEADING);
    expect(html).toContain(OMISSIONS_HEADING);
    expect(text).toContain(`${OMISSIONS_HEADING.toUpperCase()}:\n- ${expected.join("\n- ")}`);
    for (const line of expected) {
      expect(decoded(markup)).toContain(line);
      expect(decoded(html)).toContain(line);
    }
    // What the model wrote is text, never markup.
    expect(markup + html).not.toContain("<b>best</b>");
  });

  it("names the points of Meta's rules that no computer checked, as not confirmed for a stored brief (RA-5)", async () => {
    const check = "Nothing in the ad makes people feel bad about their body, looks or hygiene.";
    const { html, text, payload } = await renderSavedBrief({ ...brief(undefined), policy: { merchant_checks: [{ rule: "no_inferiority_statements", text: check }] } }, {});
    expect(payload.metaChecks).toEqual([check, "Not confirmed yet."]);
    expect(decoded(html)).toContain(META_CHECKS_HEADING);
    expect(html).toContain(check);
    expect(text).toContain(`${META_CHECKS_HEADING.toUpperCase()}:\n- ${check}\n- Not confirmed yet.`);
    expect(parseBriefPdfParams({ brandName: "K", productName: "T", campaignGoal: "G", copy: { headline: "", primaryText: "", description: "", cta: "", copywriterNote: null }, budget: {}, timing: {}, warnings: [], generatedAt: "", metaChecks: payload.metaChecks })).toMatchObject({ ok: true });
    expect((await renderSavedBrief(brief(undefined), {})).text).not.toContain(META_CHECKS_HEADING.toUpperCase());
  });

  it("shows nothing when nothing was left out", async () => {
    for (const corrections of [undefined, { corrected: [{ field: "headline", ruleIds: ["claim_price"] }], omitted: [], titleWords: [] }]) {
      const { markup, html, text } = await renderSavedBrief(brief(corrections), {});
      for (const shown of [markup, html, text]) expect(shown.toLowerCase()).not.toContain(OMISSIONS_HEADING.toLowerCase());
    }
  });
});

it("a merchant's own wording is refused with a reason they can act on (D24)", () => {
  expect(wordingRefusal({ ruleId: "claim_durability", message: "m", claim: { claim: "waterproof", category: "durability" } })).toBe("“waterproof”: We could not match this to your product details or notes.");
  expect(wordingRefusal({ ruleId: "meta_text", message: "internal" })).not.toContain("internal");
  expect(wordingRefusal({ ruleId: "copy_wording", message: 'Sibling product reference detected: "Silk Runner"' })).toBe("It names another product of your store: “Silk Runner”.");
  expect(wordingRefusal({ ruleId: "copy_wording", message: "Exclamation mark detected" })).toBe("Leave out the exclamation mark.");
  expect(wordingRefusal({ ruleId: "copy_wording", message: 'Forbidden buzzword detected: "elevate"' })).toContain("elevate");
});
