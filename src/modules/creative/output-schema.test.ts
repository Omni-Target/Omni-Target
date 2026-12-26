// @vitest-environment node
import { describe, expect, it } from "vitest";
import { copyContract, HOOK_ANGLES, HOOKS_CONTRACT, TARGETING_CONTRACT } from "./output-schema";

// The strict answers of the four model steps (Phase 6, task 5; AI-01): copy and its retry, targeting, hooks recovery.

type Schema = { type?: string; properties?: Record<string, Schema>; required?: string[]; additionalProperties?: boolean; items?: Schema; anyOf?: Schema[]; enum?: string[] };

const COPY = { headline: "h", primaryText: "p", description: "d", cta: "Learn More", copywriterNote: "n", angleUsed: "a" };
const HOOK = { angle: "Problem / Friction", visual_cue: "v", on_screen_text: "o", primary_text_hook: "p" };
const DEMOGRAPHICS = { gender: "All", demographic_justification: "j", age_min: 25, age_max: 45, age_reasoning: "r" };
const TARGETING = { demographics: DEMOGRAPHICS, creative_hooks: [HOOK] };
const without = (value: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(value).filter(([k]) => k !== key));

const contracts = [
  ["copy and copy retry", copyContract(["Shop Now", "Learn More"]), COPY],
  ["targeting", TARGETING_CONTRACT, TARGETING],
  ["hooks recovery", HOOKS_CONTRACT, { creative_hooks: [HOOK] }],
] as const;

describe.each(contracts)("%s", (_label, contract, good) => {
  const objects = (schema: Schema): Schema[] => [
    ...(schema.type === "object" ? [schema] : []),
    ...[...Object.values(schema.properties ?? {}), ...(schema.items ? [schema.items] : []), ...(schema.anyOf ?? [])].flatMap(objects),
  ];

  it("closes every object and requires all its properties", () => {
    const found = objects(contract.schema as Schema);
    expect(found.length).toBeGreaterThan(0);
    for (const object of found) {
      expect(object.additionalProperties).toBe(false);
      expect([...object.required!].sort()).toEqual(Object.keys(object.properties!).sort());
    }
  });

  it("asks the API for no count or length, which it does not enforce", () => {
    expect(JSON.stringify(contract.schema)).not.toMatch(/"(minItems|maxItems|minLength|maxLength|minimum|maximum|multipleOf|pattern|uniqueItems|format|\$ref|\$defs|\$schema)"/);
  });

  it("accepts a complete answer and refuses a missing or an extra property", () => {
    expect(contract.check(good).ok).toBe(true);
    for (const key of Object.keys(good)) expect(contract.check(without(good, key)).ok, key).toBe(false);
    expect(contract.check({ ...good, target_product_title: "Ego Pants" }).ok).toBe(false);
    for (const value of [null, [], "text", 4]) expect(contract.check(value).ok).toBe(false);
  });
});

describe("copy", () => {
  it("lists only the buttons this product is eligible for, and refuses any other", () => {
    const contract = copyContract(["Learn More", "Contact Us"]);
    expect((contract.schema as Schema).properties!.cta).toEqual({ type: "string", enum: ["Learn More", "Contact Us"] });
    expect(contract.check({ ...COPY, cta: "Contact Us" }).ok).toBe(true);
    expect(contract.check({ ...COPY, cta: "Shop Now" })).toEqual({ ok: false, issues: ["cta: invalid_value"] });
    expect(() => copyContract([])).toThrow("no eligible call to action");
  });

  it("corrects only the button's capitalisation", () => {
    const contract = copyContract(["Shop Now"]);
    expect(contract.check({ ...COPY, cta: " shop now" })).toMatchObject({ ok: true, value: { cta: "Shop Now" } });
    expect(contract.check({ ...COPY, cta: "Shop" }).ok).toBe(false);
  });

  it("allows only the note to be null; a blank note is null, never invented", () => {
    const contract = copyContract(["Learn More"]);
    expect((contract.schema as Schema).properties!.copywriterNote).toEqual({ anyOf: [{ type: "string" }, { type: "null" }] });
    for (const note of [null, "", "  \n"]) expect(contract.check({ ...COPY, copywriterNote: note })).toMatchObject({ ok: true, value: { copywriterNote: null } });
    expect(contract.check({ ...COPY, copywriterNote: " Leads on fit. " })).toMatchObject({ ok: true, value: { copywriterNote: "Leads on fit." } });
    for (const key of ["headline", "primaryText", "description", "cta", "angleUsed"]) expect(contract.check({ ...COPY, [key]: null }).ok, key).toBe(false);
  });
});

describe("targeting", () => {
  it("asks for no product title, launch timing or budget reasoning: code writes them", () => {
    expect(Object.keys((TARGETING_CONTRACT.schema as Schema).properties!)).toEqual(["demographics", "creative_hooks"]);
    for (const extra of [{ timing: { peak_days: ["Friday"] } }, { optimization_reasoning: "x" }]) expect(TARGETING_CONTRACT.check({ ...TARGETING, ...extra }).ok).toBe(false);
  });

  it("holds hooks to the listed angles", () => {
    const angle = (schema: Schema) => schema.properties!.creative_hooks.items!.properties!.angle;
    for (const contract of [TARGETING_CONTRACT, HOOKS_CONTRACT]) expect(angle(contract.schema as Schema)).toEqual({ type: "string", enum: [...HOOK_ANGLES] });
    expect(HOOKS_CONTRACT.check({ creative_hooks: [{ ...HOOK, angle: "Scarcity" }] })).toEqual({ ok: false, issues: ["creative_hooks.0.angle: invalid_value"] });
  });
});
