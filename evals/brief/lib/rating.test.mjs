// @vitest-environment node
import { describe, expect, it } from "vitest";
import { agreement, chance, CRITERIA, planRating, RATED_PRODUCTS, ratingPage, ratingResult } from "./rating.mjs";

const products = Array.from({ length: 27 }, (_, index) => `case-${index}`);
/** Invented briefs whose text says which version wrote them, so that a leak of the key would show. */
const brief = (id, mark) => ({ case_id: id, rep: 1, status: 200, copy: { headline: `${mark} ${id}`, primaryText: "Light \u2014 and <quiet>.", description: "", cta: "Shop Now" }, hooks: [{ on_screen_text: "Yours", primary_text_hook: "Line.", visual_cue: "Shot." }] });
const earlier = products.map((id) => brief(id, "Ash"));
const final = products.map((id) => brief(id, "Birch"));
const said = Object.fromEntries(products.map((id) => [id, `About ${id}.`]));
const plan = planRating({ earlier, final, products, seed: 42 });
const page = (rater) => ratingPage({ plan, rater, pack: "7", earlier, final, said });

/** A rater's file, from what they think of each version. */
const ratings = (rater, think) => ({ pack: "7", rater, scores: Object.fromEntries(plan.raters[rater].flatMap(({ final: side }, index) => Object.keys(CRITERIA).flatMap((name) => ["A", "B"]
  .map((letter) => [`${index + 1}.${letter}.${name}`, think(letter === side ? "final" : "earlier", name, index)])))) });

describe("the blind rating (task 11)", () => {
  it("shows both raters the same 20 products, each in their own order and on their own sides; the seed makes the key again", () => {
    expect(plan.products).toHaveLength(RATED_PRODUCTS);
    const [one, two] = [plan.raters[1], plan.raters[2]];
    expect(one.map(({ id }) => id).sort()).toEqual(two.map(({ id }) => id).sort());
    expect(one.map(({ id }) => id)).not.toEqual(two.map(({ id }) => id));
    for (const rater of [one, two]) expect(new Set(rater.map(({ final: side }) => side))).toEqual(new Set(["A", "B"]));
    expect(planRating({ earlier, final, products, seed: 42 })).toEqual(plan);
    expect(planRating({ earlier, final, products, seed: 43 })).not.toEqual(plan);
  });

  it("leaves out a product when either version wrote no brief for it", () => {
    const refused = final.map((one) => (one.case_id === plan.products[0] ? { ...one, status: 422, copy: null, hooks: null } : one));
    expect(planRating({ earlier, final: refused, products, seed: 42 }).products).not.toContain(plan.products[0]);
  });

  it("never says which version is which, or that there is an earlier and a final one", () => {
    for (const rater of [1, 2]) {
      const html = page(rater);
      expect(html).not.toMatch(/earlier|final|baseline|candidate|version|seed/i);
      for (const id of products) expect(html.replaceAll(`About ${id}.`, "").replaceAll(`Ash ${id}`, "").replaceAll(`Birch ${id}`, "")).not.toContain(`"${id}"`);
      expect(html).not.toContain("\u2014");
      const first = html.split("<h3>Brief A</h3>")[1].split("<h3>Brief B</h3>")[0];
      expect(first).toContain(plan.raters[rater][0].final === "A" ? "Birch" : "Ash");
    }
  });

  it("shows text as text and reaches no address", () => {
    expect(page(1)).toContain("Light, and &#60;quiet&#62;.");
    expect(page(1)).not.toMatch(/https?:|<link|src=/);
  });

  it("opens the key only when both raters have scored everything, on this pack", () => {
    const good = ratings(1, () => 4);
    expect(() => ratingResult({ plan, pack: "7", files: [good] })).toThrow("rater 2 has not finished");
    expect(() => ratingResult({ plan, pack: "7", files: [good, { ...ratings(2, () => 4), pack: "8" }] })).toThrow("another set");
    const open = ratings(2, () => 4);
    delete open.scores["3.B.voice"];
    expect(() => ratingResult({ plan, pack: "7", files: [good, open] })).toThrow("left product 3 unfinished");
  });

  it("gives each version the scores it got, whatever side it was on", () => {
    const result = ratingResult({ plan, pack: "7", files: [ratings(1, (version) => (version === "final" ? 5 : 3)), ratings(2, (version, name) => (version === "final" ? 4 : name === "voice" ? 2 : 3))] });
    expect(result.overall).toMatchObject({ earlier: 2.9, final: 4.5, difference: 1.6 });
    expect(result.criteria.voice).toMatchObject({ earlier: 2.5, final: 4.5, difference: 2 });
    expect(result.by_rater).toEqual({ 1: { earlier: 3, final: 5 }, 2: { earlier: 2.8, final: 4 } });
  });

  it("measures agreement as Krippendorff's ordinal alpha", () => {
    expect(agreement([[1, 1], [2, 2], [5, 5]])).toBe(1);
    expect(agreement([[3, 3], [3, 3]])).toBeNull();
    // By hand: 1, 2 and 3 are given 2, 3 and 3 times, so the distances are 6.25 (1 to 2), 30.25 (1 to 3) and 9 (2 to 3).
    // Observed 2 x 9 / 8 = 2.25; expected 2 x (6 x 6.25 + 6 x 30.25 + 9 x 9) / 56 = 10.714; 1 - 2.25 / 10.714 = 0.79.
    expect(agreement([[1, 1], [2, 2], [3, 3], [2, 3]])).toBeCloseTo(0.79, 3);
    const random = chance(5);
    expect(Math.abs(agreement(Array.from({ length: 4000 }, () => [1 + random(5), 1 + random(5)])))).toBeLessThan(0.05);
  });
});
