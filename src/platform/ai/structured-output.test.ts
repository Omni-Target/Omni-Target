// @vitest-environment node
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { readOutput, responseContract } from "./structured-output";

// The one definition behind a schema and its check (Phase 6, task 5; AI-01).

const contract = responseContract(z.strictObject({ cta: z.enum(["Shop Now", "Learn More"]), note: z.string().nullable(), hooks: z.array(z.strictObject({ text: z.string() })) }));
const text = (value: string) => [{ type: "text", text: value }];
const GOOD = '{"cta":"Shop Now","note":null,"hooks":[{"text":"a"}]}';

describe("the schema sent to the API", () => {
  it("closes every object, requires every property, keeps the listed values and allows null only where defined", () => {
    expect(contract.schema).toEqual({
      type: "object",
      properties: {
        cta: { type: "string", enum: ["Shop Now", "Learn More"] },
        note: { anyOf: [{ type: "string" }, { type: "null" }] },
        hooks: { type: "array", items: { type: "object", properties: { text: { type: "string" } }, required: ["text"], additionalProperties: false } },
      },
      required: ["cta", "note", "hooks"],
      additionalProperties: false,
    });
  });
});

describe("reading an answer", () => {
  it("accepts the JSON object, with or without whitespace around it, split over blocks or after a thinking block", () => {
    const value = { cta: "Shop Now", note: null, hooks: [{ text: "a" }] };
    expect(readOutput(text(GOOD), contract)).toEqual({ ok: true, value });
    expect(readOutput(text(`\n ${GOOD} \n`), contract)).toEqual({ ok: true, value });
    expect(readOutput([{ type: "thinking" }, { type: "text", text: GOOD.slice(0, 10) }, { type: "text", text: GOOD.slice(10) }], contract)).toEqual({ ok: true, value });
  });

  it("refuses anything around the object: it is never searched for inside other text", () => {
    for (const bad of [`Here it is: ${GOOD}`, `${GOOD} Done.`, "```json\n" + GOOD + "\n```", GOOD + GOOD, "", "null"]) {
      expect(readOutput(text(bad), contract).ok, bad).toBe(false);
    }
  });

  it("names where an answer is wrong and never quotes it", () => {
    const bad = readOutput(text('{"cta":"SECRET","note":"n","hooks":[{"text":1,"SECRET":"x"}]}'), contract);
    expect(bad).toEqual({ ok: false, issues: ["cta: invalid_value", "hooks.0.text: invalid_type", "hooks.0: unrecognized_keys"] });
    expect(JSON.stringify(bad)).not.toContain("SECRET");
  });

  it("ignores a tool call: it is no answer", () => {
    expect(readOutput([{ type: "tool_use", input: { cta: "Shop Now", note: null, hooks: [] } } as never], contract)).toEqual({ ok: false, issues: ["answer: not_json"] });
  });
});
