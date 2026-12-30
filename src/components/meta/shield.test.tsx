import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { META_OUTCOMES } from "@/lib/meta-eligibility";
import { type GateState, SHIELDS } from "@/lib/shield";
import { gateOf } from "./outcomes";
import { Shield } from "./shield";

const STATES = Object.keys(SHIELDS) as GateState[];
const TICK = "M9 12l2 2 4-4";

describe("the shield that stands for Meta's rules", () => {
  it("has a sign of its own for every answer, so none rests on colour alone", () => {
    expect(new Set(STATES.map((state) => SHIELDS[state].line)).size).toBe(STATES.length);
  });
  it("carries a tick only when no rule was found", () => {
    expect(STATES.filter((state) => SHIELDS[state].line.includes(TICK))).toEqual(["open"]);
    expect(META_OUTCOMES.filter((outcome) => SHIELDS[gateOf({ outcome, detail: null })].line.includes(TICK))).toEqual(["allowed"]);
  });
  it("is decoration beside the words", () => {
    for (const state of STATES) expect(renderToStaticMarkup(<Shield state={state} />)).toContain('aria-hidden="true"');
  });
  it("is kept for Meta's rules: the settings use a lock", () => {
    const folder = join(process.cwd(), "src/components/settings");
    for (const file of readdirSync(folder).filter((name) => name.endsWith(".tsx"))) expect(readFileSync(join(folder, file), "utf8")).not.toMatch(/"shield"/);
  });
});
