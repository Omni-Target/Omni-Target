import { describe, expect, it } from "vitest";
import type { CopyOutput, HookOutput } from "@/modules/creative/output-schema";
import { claimEvidenceFromSnapshot } from "@/modules/briefs/evidence-package/claim-evidence";
import { flaggedBy, type Finding } from "@/modules/creative/final-read";
import { applyCorrections, applyRead, correctionRequest, openDraft, pruneBrief, reviewBrief, reviewEdit, reviewOutcome, textsOf, type BriefDraft, type BriefRules } from "./brief-repair";
import { BriefContentError } from "./generation-errors";

/** Targeted correction (Phase 6, task 6; owner decision 2026-12-26): one bad line never costs the merchant the rest of the brief. */
const TITLE = "Ember Oak Desk";
const rulesFor = (title = TITLE, description = "Handmade. Solid oak construction. Scratch-resistant surface. Holds 40 kg."): BriefRules => ({
  evidence: claimEvidenceFromSnapshot({ title, brandName: "Ember", description, siblingTitles: ["Tidewater Lamp"] }),
  target: { id: "1", title, description, product_type: "Desks" },
  catalog: [{ id: "2", title: "Tidewater Lamp" }],
});
const RULES = rulesFor();
const COPY: CopyOutput = {
  headline: "A desk built from solid oak", primaryText: "Handmade from solid oak. The surface is scratch-resistant.", description: "A handmade oak desk.",
  cta: "Shop Now", copywriterNote: "It leads with the material.", angleUsed: "Material: solid oak",
} as CopyOutput;
const HOOKS: HookOutput[] = [
  { angle: "Problem / Friction", visual_cue: "Hands clear a cluttered table at dawn.", on_screen_text: "Clear the morning mess", primary_text_hook: "Every paper finds its place before coffee." },
  { angle: "Material / Craftsmanship", visual_cue: "Slow pan along the grain.", on_screen_text: "Handmade from solid oak", primary_text_hook: "Run a palm along the grain." },
  { angle: "Identity / Status", visual_cue: "A writer sits down in a sunlit studio.", on_screen_text: "For people who write daily", primary_text_hook: "Your best chapter deserves a proper seat." },
];
const draft = (copy: Partial<CopyOutput> = {}, hooks: HookOutput[] = HOOKS): BriefDraft => openDraft({ ...COPY, ...copy }, hooks, RULES);
const withHook = (index: number, change: Partial<HookOutput>) => HOOKS.map((hook, at) => (at === index ? { ...hook, ...change } : hook));
const fieldsOf = (one: BriefDraft) => [...new Set(reviewBrief(one, RULES).problems.map((problem) => problem.field))];
const pruned = (one: BriefDraft, rules = RULES) => {
  const result = pruneBrief(one, rules);
  if (!result.usable) throw new Error(`refused: ${result.problems.map((problem) => problem.ruleId).join()}`);
  return result;
};

it("finds nothing wrong with a brief that says what the merchant says, and changes nothing in it", () => {
  expect(reviewBrief(draft(), RULES).problems).toEqual([]);
  expect(reviewOutcome([])).toBeNull();
  expect(pruned(draft())).toMatchObject({ draft: { copy: COPY, hooks: HOOKS }, omitted: [] });
});

describe("the review", () => {
  it.each<[string, Partial<CopyOutput>, HookOutput[], string]>([
    ["the headline", { headline: "A certified oak desk" }, HOOKS, "headline"],
    ["the primary text", { primaryText: "Handmade from solid oak. The surface is scratch-proof." }, HOOKS, "primaryText"],
    ["one hook's visual direction", {}, withHook(1, { visual_cue: "Overlay: tested for 10 years." }), "hook_2.visual_cue"],
    ["another product's name", { description: "It pairs with the Tidewater Lamp." }, HOOKS, "description"],
  ])("names %s alone", (_label, copy, hooks, field) => {
    expect(fieldsOf(draft(copy, hooks))).toEqual([field]);
  });

  it("asks only for the wrong fields, and shows the rest as text to leave alone", () => {
    const one = draft({ headline: "A certified oak desk" });
    const request = correctionRequest(one, reviewBrief(one, RULES).problems);
    expect(request.match(/^id: /gm)).toEqual(["id: "]);
    expect(request).toMatch(/^Correct this field\./);
    expect(request).toContain(`primaryText: ${JSON.stringify(COPY.primaryText)}`);
  });
});

describe("hooks that share words (rules version 2)", () => {
  const snowboard = { ...rulesFor("The Alpine Snowboard", "A snowboard."), catalog: [] };
  const repeats = (...hooks: Array<[string, string]>) => reviewBrief(openDraft(COPY, hooks.map(([on_screen_text, primary_text_hook], index) => ({ ...HOOKS[index], on_screen_text, primary_text_hook })), snowboard), snowboard)
    .problems.filter((problem) => problem.ruleId === "hook_repeated").map((problem) => problem.field);

  it("ordinary words, the setting and the product's own word in any form are no repeat", () => {
    expect(repeats(
      ["Stop fighting the wrong board", "The right setup changes everything about how your day on the mountain goes."],
      ["Your mountain. Your board.", "Some riders just blend in. Others show up with a board that says they mean it."],
      ["Ready without a second thought", "Actually, the whole thing takes a minute. Another run is already waiting."],
    )).toEqual([]);
  });

  it("two hooks that make the same point still are one", () => {
    expect(repeats(["Collars that sag", "The neckline gives up after one summer."], ["Clear the morning mess", "Every paper finds its place."], ["The neckline most tees get wrong", "Ever wonder why collars curl by the end of summer?"]))
      .toEqual(["hook_3.on_screen_text", "hook_3.primary_text_hook", "hook_3.visual_cue"]);
  });

  it("two words in common, a shortened \"does not\" and the brand's name are no repeat (2026-12-27)", () => {
    const branded = { ...snowboard, evidence: { ...snowboard.evidence, brand: "Northern Thread" } };
    const hooks = ([["Dry by midday?", "It doesn't have to be part of your morning routine. Northern Thread sees to that."], ["Clear the morning mess", "Every paper finds its place."], ["One step. Done.", "Your morning routine doesn't need more. Northern Thread's answer is one swipe."]] as const)
      .map(([on_screen_text, primary_text_hook], index) => ({ ...HOOKS[index], on_screen_text, primary_text_hook }));
    expect(reviewBrief(openDraft(COPY, hooks, branded), branded).problems.filter(({ ruleId }) => ruleId === "hook_repeated")).toEqual([]);
  });
});

describe("the correction", () => {
  const one = draft({ headline: "A certified oak desk" });
  const { problems } = reviewBrief(one, RULES);

  it("replaces only what was asked for: an unknown field and an empty text change nothing", () => {
    const fixed = applyCorrections(one, problems, [{ id: "headline", text: "Solid oak, made by hand" }, { id: "description", text: "Rewritten." }, { id: "hook_9.visual_cue", text: "x" }], RULES);
    expect(fixed.copy).toEqual({ ...COPY, headline: "Solid oak, made by hand" });
    expect(fixed.hooks).toEqual(HOOKS);
    expect(applyCorrections(one, problems, [{ id: "headline", text: "  " }], RULES).copy!.headline).toBe("A certified oak desk");
  });

  it("replaces a repeated hook as a whole, under an unused angle, or not at all", () => {
    const repeated = draft({}, withHook(2, { angle: "Problem / Friction" }));
    const found = reviewBrief(repeated, RULES).problems;
    expect([...new Set(found.map((problem) => problem.field))]).toEqual(["hook_3.on_screen_text", "hook_3.primary_text_hook", "hook_3.visual_cue"]);
    const whole = [{ id: "hook_3.on_screen_text", text: "Built for the way you write" }, { id: "hook_3.primary_text_hook", text: "Sit down and begin." }, { id: "hook_3.visual_cue", text: "A pen meets paper." }];
    const fixed = applyCorrections(repeated, found, whole, RULES);
    expect(fixed.hooks[2]).toMatchObject({ on_screen_text: "Built for the way you write", visual_cue: "A pen meets paper." });
    expect(new Set(fixed.hooks.map((hook) => hook.angle)).size).toBe(3);
    expect(applyCorrections(repeated, found, whole.slice(0, 2), RULES).hooks[2]).toEqual(repeated.hooks[2]);
  });
});

describe("a line the correction keeps (performance step 3)", () => {
  const VEST = rulesFor("Trail Vest", "Running vest with two soft-flask pockets.");
  const vestCopy = { ...COPY, headline: "Light on every trail", primaryText: "The two flask pockets sit close. The rest is air.", description: "Works as well over denim as over tights." };
  const vestHooks = HOOKS.map((hook, index) => (index === 1 ? { ...hook, on_screen_text: "Run your own line" } : hook));
  const open = (copy: Partial<CopyOutput> = {}, hooks = vestHooks) => openDraft({ ...vestCopy, copywriterNote: null, ...copy }, hooks, VEST);
  const reviewed = (one: BriefDraft) => reviewBrief(one, VEST).problems;
  const KEEP_POCKETS = { id: "primaryText", keep: "merchant_says_it", quote: "two soft-flask pockets", text: "It has pockets for two soft flasks." } as const;
  const KEEP_DENIM = { id: "description", keep: "about_another_thing", quote: "denim", text: "Works over any layer." } as const;

  it("stays exactly as written, through the last check too, and the brief records why", () => {
    const one = open();
    expect([...new Set(reviewed(one).map((problem) => problem.field))]).toEqual(["primaryText", "description"]);
    const kept = applyCorrections(one, reviewed(one), [KEEP_POCKETS, KEEP_DENIM], VEST);
    expect(kept.copy).toEqual(one.copy);
    expect(reviewed(kept)).toEqual([]);
    const final = pruned(pruned(kept, VEST).draft, VEST);
    expect(final).toMatchObject({ draft: { copy: one.copy, hooks: vestHooks }, omitted: [] });
    expect(final.draft.kept).toMatchObject([
      { field: "primaryText", reason: "merchant_says_it", quote: "two soft-flask pockets", claims: [{ category: "dimensions" }] },
      { field: "description", reason: "about_another_thing", quote: "denim", claims: [{ claim: "denim", category: "materials" }] },
    ]);
  });

  it("is corrected instead when the reason does not hold", () => {
    const one = open();
    const fixed = applyCorrections(one, reviewed(one), [{ ...KEEP_POCKETS, quote: "two flask pockets, handmade" }, { ...KEEP_DENIM, keep: "merchant_says_it" }], VEST);
    expect(fixed.copy).toMatchObject({ primaryText: KEEP_POCKETS.text, description: KEEP_DENIM.text });
    expect(fixed.kept ?? []).toEqual([]);
  });

  it("is offered only where nothing but plain description was found", () => {
    const one = open({ headline: "Certified pockets", primaryText: "Certified, with two flask pockets.", description: "Free returns over denim." }, vestHooks.map((hook, index) => (index === 0 ? { ...hook, on_screen_text: "Made in Portugal" } : hook)));
    expect(correctionRequest(one, reviewed(one))).not.toMatch(/may keep/i);
    const plain = open({ headline: "Certified pockets" });
    const parts = correctionRequest(plain, reviewed(plain)).split("\n\n");
    expect(parts.filter((part) => /may keep/i.test(part)).map((part) => /^id: (\S+)/.exec(part)?.[1])).toEqual(["primaryText", "description"]);
  });

  it.each<[string, Partial<CopyOutput>, HookOutput[], string]>([
    ["a restricted claim beside a plain one", { primaryText: "Certified, with two flask pockets. The rest is air." }, vestHooks, "primaryText"],
    ["demand", { description: "The one runners keep coming back for, over denim." }, vestHooks, "description"],
    ["a price", { description: "Yours for $40, over denim." }, vestHooks, "description"],
    ["an origin", { description: "Made in Portugal, for denim days." }, vestHooks, "description"],
    ["a store policy", { description: "Free returns within 30 days, denim or not." }, vestHooks, "description"],
    ["wording", { description: "Step into denim days." }, vestHooks, "description"],
    ["another product's name", { description: "Denim, next to the Tidewater Lamp." }, vestHooks, "description"],
    ["a length", { headline: "Two flask pockets that sit close on every trail you run this year and next" }, vestHooks, "headline"],
    ["a repeated hook", {}, vestHooks.map((hook, index) => (index === 2 ? { ...hook, angle: "Problem / Friction" as const, primary_text_hook: "Over denim, too." } : hook)), "hook_3.primary_text_hook"],
  ])("never overrides a hard rule: %s", (_label, copy, hooks, field) => {
    const one = open(copy, hooks);
    const found = reviewed(one);
    expect(found.map((problem) => problem.field)).toContain(field);
    for (const keep of ["merchant_says_it", "about_another_thing"] as const) {
      for (const quote of ["two soft-flask pockets", "denim"]) {
        const result = applyCorrections(one, found, [{ id: field, keep, quote, text: "" }], VEST);
        expect(result.kept ?? []).toEqual([]);
        expect(reviewed(result).filter((problem) => problem.field === field)).toEqual(found.filter((problem) => problem.field === field));
      }
    }
  });

  it("is checked again every time: a kept line written into a draft clears nothing the rules refuse", () => {
    const text = "Certified for denim days.";
    const forged: BriefDraft = { ...open({ description: text }), kept: [{ field: "description", text, reason: "about_another_thing", quote: "denim", claims: [] }] };
    expect(reviewed(forged).map((problem) => problem.ruleId)).toContain("claim_certification");
    const elsewhere: BriefDraft = { ...open(), kept: [{ field: "headline", text: vestCopy.description, reason: "about_another_thing", quote: "denim", claims: [] }] };
    expect(reviewed(elsewhere).map((problem) => problem.field)).toContain("description");
  });

  it("follows its hook when an earlier one is left out, and goes when its own is", () => {
    const hooks = vestHooks.map((hook, index) => ({ ...hook, ...(index === 0 ? { on_screen_text: "Certified" } : {}), ...(index === 2 ? { primary_text_hook: "Swap the denim for a trail." } : {}) }));
    const one = open({ primaryText: "It sits close. The rest is air.", description: "A vest for the long way home." }, hooks);
    const kept = applyCorrections(one, reviewed(one), [{ id: "hook_3.primary_text_hook", keep: "about_another_thing", quote: "denim", text: "" }], VEST);
    const result = pruned(kept, VEST);
    expect(result.draft.hooks.map((hook) => hook.primary_text_hook)).toEqual([HOOKS[1].primary_text_hook, "Swap the denim for a trail."]);
    expect(result.draft.kept).toHaveLength(1);
    expect(pruned(result.draft, VEST).omitted).toEqual([]);
    expect(pruned({ ...result.draft, hooks: result.draft.hooks.slice(0, 1) }, VEST).draft.kept).toEqual([]);
  });
});

describe("what is still wrong is left out, and nothing else", () => {
  it("one sentence of the primary text", () => {
    const result = pruned(draft({ primaryText: "Handmade from solid oak. It is scratch-proof. The surface is scratch-resistant." }));
    expect(result.draft.copy).toEqual(COPY);
    expect(result.omitted).toMatchObject([{ field: "primaryText", what: "sentences", ruleIds: ["claim_durability"] }]);
  });

  it("the description or the note, whole when none of it can stay", () => {
    const result = pruned(draft({ description: "A certified oak desk.", copywriterNote: "It leads on the lab tests." }));
    expect(result.draft.copy).toEqual({ ...COPY, description: "", copywriterNote: null });
    expect(result.omitted.map(({ field, what }) => [field, what])).toEqual([["description", "field"], ["copywriterNote", "field"]]);
  });

  it("the headline, which becomes the product's exact title", () => {
    const result = pruned(draft({ headline: "A certified oak desk" }));
    expect(result.draft.copy!.headline).toBe(TITLE);
    expect(result.omitted).toMatchObject([{ field: "headline", what: "replaced_by_title" }]);
  });

  it("one hook: the other two stay as they were", () => {
    const result = pruned(draft({}, withHook(1, { on_screen_text: "Lab-tested solid oak" })));
    expect(result.draft).toEqual({ copy: COPY, hooks: [HOOKS[0], HOOKS[2]] });
    expect(result.omitted).toMatchObject([{ field: "hook_2", what: "hook" }]);
  });

  it("of more than three hooks, the unsound one", () => {
    const spare: HookOutput = { angle: "Contrarian / Curiosity", visual_cue: "An empty room.", on_screen_text: "Lab-tested solid oak", primary_text_hook: "Look again." };
    expect(draft({}, [spare, ...HOOKS]).hooks).toEqual(HOOKS);
  });

  it("a primary text of one sentence is worth a correction, but is no reason to leave it out", () => {
    const one = draft({ primaryText: "Handmade from solid oak." });
    expect(reviewOutcome(reviewBrief(one, RULES).problems)).toEqual({ outcome: "style_rules_failed", ruleIds: ["primary_text_sentences"] });
    expect(pruned(one)).toMatchObject({ draft: { copy: { primaryText: "Handmade from solid oak." } }, omitted: [] });
  });
});

describe("a restricted word in the product's title costs neither the headline nor the brief (owner decision 2026-12-27)", () => {
  const PLAIN: CopyOutput = { ...COPY, headline: "Cut wide, worn soft", primaryText: "Pull it on and go. It sits easy all day.", description: "An easy layer for slow mornings.", copywriterNote: null, angleUsed: "Ease" } as CopyOutput;
  const LINES: HookOutput[] = [
    { angle: "Problem / Friction", visual_cue: "Hands reach into an open bag.", on_screen_text: "Find it on the first try", primary_text_hook: "Mornings move faster than you do." },
    { angle: "Identity / Status", visual_cue: "A slow walk through a market.", on_screen_text: "Goes where you go", primary_text_hook: "Out before the city wakes." },
    { angle: "Usability / Transformation", visual_cue: "One hand, a doorway, morning light.", on_screen_text: "Ready before the kettle boils", primary_text_hook: "One less thing to think about." },
  ];
  const fix = (title: string, copy: Partial<CopyOutput>, hooks = LINES) => {
    const rules = rulesFor(title, `${title}, made for every day.`);
    return pruned(openDraft({ ...PLAIN, ...copy }, hooks, rules), rules);
  };

  it.each([
    // The headline keeps everything but the word.
    ["Organic Cotton Tee", "Organic cotton, worn soft", "Cotton, worn soft", "title_words"],
    ["Organic Cotton Tee", "The Organic Cotton Tee", "The Cotton Tee", "title_words"],
    // The word is used in another way: the name without it.
    ["Organic Cotton Tee", "Go organic", "Cotton Tee", "replaced_by_neutral"],
    ["Recycled Plastic Bottle", "A second life, recycled", "Plastic Bottle", "replaced_by_neutral"],
    // "Leather Bag" would claim leather, so a line of the brief that passed stands in.
    ["Vegan Leather Bag", "Vegan Leather Bag", "Find it on the first try", "replaced_by_neutral"],
    ["Certified Organic", "Certified organic, always", "Find it on the first try", "replaced_by_neutral"],
  ])("%s, headline %s: %s", (title, headline, kept, what) => {
    const result = fix(title, { headline });
    expect(result.draft.copy).toEqual({ ...PLAIN, headline: kept });
    expect(result.draft.copy!.headline).not.toBe(title);
    expect(result.omitted).toMatchObject([{ field: "headline", what }]);
    expect(result.claims.unsupported).toEqual([]);
  });

  it("a headline that already leaves the word out is not touched", () => {
    expect(fix("Organic Cotton Tee", {})).toMatchObject({ draft: { copy: PLAIN, hooks: LINES }, omitted: [] });
  });

  it("takes only the word out of the rest of the brief, and a sentence that is about it whole", () => {
    const result = fix("Organic Cotton Tee", { primaryText: "Soft organic cotton, cut wide. It is organic through and through. Pull it on and go.", description: "An organic cotton layer for slow mornings." },
      [{ ...LINES[0], on_screen_text: "Organic cotton, no fuss" }, LINES[1], LINES[2]]);
    expect(result.draft.copy).toMatchObject({ headline: PLAIN.headline, primaryText: "Soft cotton, cut wide. Pull it on and go.", description: "A cotton layer for slow mornings." });
    expect(result.draft.hooks[0].on_screen_text).toBe("Cotton, no fuss");
    expect(result.omitted.map(({ field, what }) => [field, what])).toEqual([["hook_1.on_screen_text", "title_words"], ["primaryText", "sentences"], ["description", "title_words"]]);
  });

  it("no fallback says more than the merchant did", () => {
    // "Oak" is nowhere in this product's information, so no part of the headline that names it survives.
    expect(fix("Organic Cotton Tee", { headline: "Organic oak and certified linen" }).draft.copy!.headline).toBe("Cotton Tee");
    const lines = LINES.map((hook) => ({ ...hook, on_screen_text: "Lab-tested to last" }));
    const rules = rulesFor("Vegan Leather Bag", "A bag.");
    expect(pruneBrief(openDraft({ ...PLAIN, headline: "Vegan Leather Bag" }, lines, rules), rules)).toMatchObject({ usable: false });
  });
});

describe("Meta's wording rules (OT-ONEOFF-01; owner decision RA-5)", () => {
  const META: BriefRules = { ...RULES, meta: { textRules: ["no_wearable_only_weight_claims", "no_inferiority_statements"], minimumAge: 18 } };
  const CLAIM = "Lose weight just by wearing it.";

  it("are checked on every text of the ad with its other rules, and only when the product has them", () => {
    const one = draft({ primaryText: `${COPY.primaryText} ${CLAIM}`, copywriterNote: CLAIM }, withHook(1, { visual_cue: CLAIM }));
    const meta = (rules: BriefRules) => reviewBrief(one, rules).problems.filter((problem) => problem.ruleId.startsWith("meta_"));
    // The note is for the merchant and is no part of the ad.
    expect(meta(META).map(({ field, ruleId }) => [field, ruleId])).toEqual([["primaryText", "meta_no_wearable_only_weight_claims"], ["hook_2.visual_cue", "meta_no_wearable_only_weight_claims"]]);
    expect(meta(META)[0].message).toContain("Do not say or suggest that wearing the product is enough to lose weight.");
    expect(meta(RULES)).toEqual([]);
  });

  it("cost the brief only the sentence or the hook that breaks one", () => {
    const result = pruned(draft({ primaryText: `${COPY.primaryText} ${CLAIM}` }, withHook(1, { primary_text_hook: CLAIM })), META);
    expect(result.draft).toMatchObject({ copy: { primaryText: COPY.primaryText }, hooks: [HOOKS[0], HOOKS[2]] });
    expect(Object.fromEntries(result.omitted.map(({ field, ruleIds }) => [field, ruleIds.some((id) => id.startsWith("meta_"))]))).toEqual({ primaryText: true, hook_2: true });
  });

  it("refuse the brief, as Meta's rules and not as a style problem, when nothing usable is left", () => {
    const result = pruneBrief(draft({ primaryText: CLAIM }), META);
    expect(result.usable).toBe(false);
    const { problems } = result as Extract<typeof result, { usable: false }>;
    // What the merchant did not state comes first: they can add it to the product.
    expect(BriefContentError.from(problems.filter((problem) => !problem.claim)).code).toBe("policy_constraint_violation");
    expect(BriefContentError.from(reviewBrief(draft({ headline: "A certified oak desk" }), META).problems).code).toBe("claims_unsupported");
  });
});

describe("what the final read found (D21)", () => {
  const read = (one: BriefDraft, ...findings: Array<[line: string, quote: string]>) => pruneBrief(one, {
    ...RULES, flagged: flaggedBy(findings.map(([line, quote]): Finding => ({ line, quote, kind: "customer_opinion", certain: "yes", why: "" })), textsOf(one), RULES.evidence).flagged,
  });

  it("costs the brief only that sentence, field or hook, and is recorded with its words and its reason", () => {
    const one = draft({ primaryText: `${COPY.primaryText} It won me over by lunch.`, copywriterNote: "It won me over." }, withHook(1, { primary_text_hook: "It won me over." }));
    expect(reviewBrief(one, RULES).problems).toEqual([]);
    const result = read(one, ["primaryText", "won me over"], ["copywriterNote", "won me over"], ["hook_2.primary_text_hook", "It won me over."]);
    expect(result).toMatchObject({ usable: true, draft: { copy: { ...COPY, copywriterNote: null }, hooks: [HOOKS[0], HOOKS[2]] } });
    const { omitted } = result as Extract<typeof result, { usable: true }>;
    expect(omitted.map(({ field, what }) => [field, what])).toEqual([["hook_2", "hook"], ["primaryText", "sentences"], ["copywriterNote", "field"]]);
    expect(omitted[1]).toMatchObject({ ruleIds: ["read_customer_opinion"], claims: [{ claim: "won me over", category: "demand" }] });
  });

  it("gives a headline the product's name instead, also when the headline contained it", () => {
    for (const quote of ["won me over", "not in the line"]) {
      expect(read(draft({ headline: `${TITLE} won me over` }), ["headline", quote])).toMatchObject({ usable: true, draft: { copy: { headline: TITLE } } });
    }
  });

  it("leaves no usable brief when no primary text or no hook can stay", () => {
    expect(read(draft(), ["primaryText", "not in the line"])).toMatchObject({ usable: false });
    expect(read(draft(), ...HOOKS.map((hook, index): [string, string] => [`hook_${index + 1}.on_screen_text`, hook.on_screen_text]))).toMatchObject({ usable: false });
  });
});

describe("the final reader's own rewrites (owner decision D25)", () => {
  const FALSE_LINE = "It never needs any care.";
  const found = (line: string, quote: string, change: Partial<Finding> = {}): Finding => ({ line, quote, kind: "not_in_shop_text", certain: "yes", why: "The merchant does not say it.", ...change });
  const read = (one: BriefDraft, findings: Finding[], rewrites: Record<string, string>, rules = RULES) => {
    expect(reviewBrief(one, rules).problems).toEqual([]);
    const { result, read: record } = applyRead(one, flaggedBy(findings, textsOf(one), rules.evidence), Object.entries(rewrites).map(([line, text]) => ({ line, text })), rules);
    if (!result.usable) throw new Error("refused");
    return { ...result, record };
  };
  const wrong = draft({ primaryText: `Handmade from solid oak. ${FALSE_LINE}` });

  it.each(["yes", "no"] as const)("a rewrite that keeps every rule takes the line's place, when the reader is certain: %s", (certain) => {
    const finding = found("primaryText", "never needs any care", { certain });
    const { draft: after, omitted, record } = read(wrong, [finding], { primaryText: "Handmade from solid oak \u2014 the surface is scratch-resistant." });
    // Its dash is made calm, like the dash in any other answer.
    const text = "Handmade from solid oak, the surface is scratch-resistant.";
    expect(after).toEqual({ copy: { ...COPY, primaryText: text }, hooks: HOOKS });
    expect(omitted).toEqual([]);
    expect(record).toEqual({ rewritten: [{ field: "primaryText", before: wrong.copy!.primaryText, after: text, findings: [finding] }], removed: [], doubts: [] });
  });

  it("a hook is put right instead of lost", () => {
    const one = draft({}, withHook(1, { primary_text_hook: FALSE_LINE }));
    const { draft: after } = read(one, [found("hook_2.primary_text_hook", FALSE_LINE)], { "hook_2.primary_text_hook": "Run a palm along the grain." });
    expect(after.hooks).toEqual(HOOKS);
  });

  const META = { ...RULES, meta: { textRules: ["no_alcohol_depiction"], minimumAge: null } };
  const VOICE = { ...RULES, voice: { emDashesAllowed: false, avoidedWords: ["sturdy"], defaultTone: null } };
  it.each<[string, string, BriefRules]>([
    ["makes a claim the merchant did not", "Handmade from solid oak. The surface is waterproof.", RULES],
    ["still says what was reported", "Handmade from solid oak, and it never needs any care.", RULES],
    ["names another product", "Handmade from solid oak. It pairs with the Tidewater Lamp.", RULES],
    ["is too long", "Handmade from solid oak. The surface is scratch-resistant. It holds 40 kg. Sit down and write. Then write more.", RULES],
    ["breaks Meta's wording", "Handmade from solid oak. Set down a glass of wine.", META],
    ["uses a word the brand avoids", "Handmade from solid oak. A sturdy place to write.", VOICE],
    ["is empty", " ", RULES],
  ])("one that %s is not used, and the false words are left out", (_what, text, rules) => {
    for (const certain of ["yes", "no"] as const) {
      const { draft: after, omitted, record } = read(wrong, [found("primaryText", "never needs any care", { certain })], { primaryText: text }, rules);
      expect(after.copy!.primaryText).toBe("Handmade from solid oak.");
      expect(omitted).toMatchObject([{ field: "primaryText", what: "sentences", ruleIds: ["read_not_in_shop_text"] }]);
      expect(record).toMatchObject({ rewritten: [], removed: [{ field: "primaryText", quote: "never needs any care", certain }], doubts: [] });
    }
  });

  it("one that repeats another hook is not used", () => {
    const one = draft({}, withHook(1, { on_screen_text: "No care needed" }));
    const repeat = HOOKS[0].on_screen_text;
    const { draft: after, record } = read(one, [found("hook_2.on_screen_text", "No care needed")], { "hook_2.on_screen_text": `${repeat}. ${HOOKS[0].primary_text_hook}` });
    expect(after.hooks).toEqual([HOOKS[0], HOOKS[2]]);
    expect(record.rewritten).toEqual([]);
  });

  it("a line with two findings needs both put right", () => {
    const one = draft({ primaryText: `${FALSE_LINE} It suits every room.` });
    const both = [found("primaryText", "never needs any care"), found("primaryText", "suits every room")];
    expect(read(one, both, { primaryText: "Handmade from solid oak. Two sides, one top." }).record.rewritten).toMatchObject([{ findings: both }]);
    expect(applyRead(one, flaggedBy(both, textsOf(one), RULES.evidence), [{ line: "primaryText", text: "Handmade from solid oak. It suits every room." }], RULES).result.usable).toBe(false);
  });

  it("the merchant's own words are never replaced: a rewrite without them is not used, and one for a line with nothing else wrong is ignored", () => {
    const one = draft({ primaryText: `It has a scratch-resistant surface. ${FALSE_LINE}` });
    const own = found("primaryText", "scratch-resistant surface", { kind: "contradicts_photo" });
    // Two words show nothing; three the merchant uses in a row do.
    const said = { ...RULES, evidence: claimEvidenceFromSnapshot({ title: TITLE, brandName: "Ember", description: "Handmade. Solid oak construction. It has a scratch-resistant surface.", siblingTitles: ["Tidewater Lamp"] }) };
    const mixed = read(one, [{ ...own, quote: "has a scratch-resistant surface" }, found("primaryText", "never needs any care")], { primaryText: "Handmade from solid oak. Sit down and write." }, said);
    expect(mixed.draft.copy!.primaryText).toBe("It has a scratch-resistant surface.");
    expect(mixed.record).toMatchObject({ rewritten: [], removed: [{ quote: "never needs any care" }], doubts: [{ kind: "contradicts_photo" }] });
    const alone = read(draft({ primaryText: "It has a scratch-resistant surface. Sit down and write." }), [{ ...own, quote: "has a scratch-resistant surface" }], { primaryText: "Handmade from solid oak. Sit down." }, said);
    expect(alone.draft.copy!.primaryText).toBe("It has a scratch-resistant surface. Sit down and write.");
    expect(alone.record).toMatchObject({ rewritten: [], removed: [], doubts: [{ kind: "contradicts_photo" }] });
  });

  it("a doubt about the photo is settled by a rewrite that holds, and otherwise asks the merchant (D24)", () => {
    const doubt = found("primaryText", "never needs any care", { kind: "contradicts_photo", certain: "no" });
    expect(read(wrong, [doubt], { primaryText: "Handmade from solid oak. The surface is scratch-resistant." }).record).toMatchObject({ rewritten: [{ findings: [doubt] }], doubts: [] });
    for (const rewrites of [{}, { primaryText: "Handmade from solid oak. The surface is waterproof." }] as Array<Record<string, string>>) {
      const asked = read(wrong, [doubt], rewrites);
      expect(asked.draft).toEqual(wrong);
      expect(asked.record).toEqual({ rewritten: [], removed: [], doubts: [doubt] });
    }
    // When it is certain, the words go.
    expect(read(wrong, [{ ...doubt, certain: "yes" }], {}).draft.copy!.primaryText).toBe("Handmade from solid oak.");
  });

  it("a mere doubt never costs the merchant the whole brief; a certain finding still can", () => {
    const doubt = found("primaryText", "not in the line", { certain: "no" });
    const kept = read(wrong, [doubt, found("headline", "built from")], {});
    expect(kept.draft.copy).toMatchObject({ primaryText: wrong.copy!.primaryText, headline: TITLE });
    expect(kept.record).toMatchObject({ removed: [{ field: "headline" }], doubts: [doubt] });
    expect(applyRead(wrong, flaggedBy([{ ...doubt, certain: "yes" }], textsOf(wrong), RULES.evidence), [], RULES).result.usable).toBe(false);
  });
});

describe("the whole brief is refused only when no usable one is left", () => {
  it("no sentence of the primary text can stay", () => {
    expect(pruneBrief(draft({ primaryText: "It is certified. It is scratch-proof." }), RULES)).toMatchObject({ usable: false });
  });

  it("no hook can stay", () => {
    expect(pruneBrief(draft({}, HOOKS.map((hook) => ({ ...hook, on_screen_text: "Lab-tested oak" }))), RULES)).toMatchObject({ usable: false });
  });

  it("never for length alone: a headline that is only too long stays when the title is too long to replace it", () => {
    const long = "Ember Oak Writing Desk with Hidden Drawer and Brass Legs";
    const rules = rulesFor(long);
    const headline = "A solid oak desk made by hand for people who write daily";
    expect(pruned(openDraft({ ...COPY, headline }, HOOKS, rules), rules).draft.copy!.headline).toBe(headline);
    expect(pruned(openDraft({ ...COPY, headline: "A certified oak desk" }, HOOKS, rules), rules).draft.copy!.headline).toBe(long);
    const more = ["before the first coffee of the day", "planed, sanded and oiled by hand", "in any room with a good window"];
    const wordy = HOOKS.map((hook, index) => ({ ...hook, on_screen_text: `${hook.on_screen_text}, ${more[index]}` }));
    expect(pruned(draft({}, wordy)).draft.hooks).toHaveLength(3);
  });
});

describe("a merchant's own new wording (owner decision D24)", () => {
  const broken = (field: string, before: string, after: string, rules = RULES) => reviewEdit(field, before, after, rules).problems.map(({ ruleId, claim }) => claim?.claim ?? ruleId);

  it("is held to the same rules as the brief's", () => {
    expect(broken("primaryText", COPY.primaryText, "Handmade from solid oak, with a scratch-resistant surface.")).toEqual([]);
    expect(broken("primaryText", COPY.primaryText, "Handmade from solid oak. The surface is waterproof.")).toEqual(["waterproof"]);
    expect(broken("description", COPY.description, "It pairs with the Tidewater Lamp.")).toEqual(["copy_wording"]);
    expect(broken("hook_1.on_screen_text", HOOKS[0].on_screen_text, "Only $20 today")).toEqual(["Only $20"]);
  });

  it("answers for what it adds alone: not for what the field was saved with, nor for a short text", () => {
    const saved = "The surface is waterproof. Solid oak, by hand.";
    expect(broken("primaryText", saved, "The surface is waterproof. Solid oak.")).toEqual([]);
    expect(broken("primaryText", saved, "The surface is waterproof and fireproof.")).toEqual(["fireproof"]);
    expect(broken("primaryText", COPY.primaryText, "Oak.")).toEqual([]);
  });

  it("says when the offer it states ends", () => {
    expect(reviewEdit("primaryText", COPY.primaryText, "Handmade from solid oak.", RULES).offerValidUntil).toBeNull();
  });
});
