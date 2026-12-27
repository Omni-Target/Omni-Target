// Phase 6, task 11: one blind rating by two people (decision D13). Twenty invented products, each with two briefs: the one the
// earlier version wrote and the one the final version wrote. Each rater gets one page that works without a network, with its own
// order and its own sides. No page says which version a brief is from, and no model judges anything. Pure.

export const RATED_PRODUCTS = 20;
/** The approved rubric. Each brief is scored from 1 to 5 on every line. */
export const CRITERIA = Object.freeze({
  clarity: "Clear: I understand at once what is for sale",
  persuasiveness: "Persuasive: it would make the right buyer look further",
  specificity: "Specific: it is about this product, not any product",
  voice: "Voice: it sounds natural, and like one brand from start to end",
  faithfulness: "Faithful: it says only what the merchant says",
});
const NAMES = Object.keys(CRITERIA);
export const RATERS = Object.freeze([1, 2]);

const accepted = (record) => record?.status === 200 && Boolean(record.copy) && Array.isArray(record.hooks) && record.hooks.length > 0;
function shuffled(list, random) {
  const all = [...list];
  for (let index = all.length - 1; index > 0; index -= 1) {
    const other = random(index + 1);
    [all[index], all[other]] = [all[other], all[index]];
  }
  return all;
}
/** Repeatable chance from a recorded seed (mulberry32), so that the key can be made again and checked. */
export function chance(seed) {
  let state = seed >>> 0;
  return (count) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296) * count);
  };
}

/**
 * Which products are rated, and where each rater sees the final version. The key stays closed until both have finished.
 * @param {string[]} products the cases that may be shown: invented products only, because the pages leave this machine
 */
export function planRating({ earlier, final, products, seed }) {
  const random = chance(seed);
  const first = (records) => { const found = new Map(); for (const record of records) if (accepted(record) && !found.has(record.case_id)) found.set(record.case_id, record); return found; };
  const [before, after] = [first(earlier), first(final)];
  const chosen = shuffled(products.filter((id) => before.has(id) && after.has(id)), random).slice(0, RATED_PRODUCTS);
  return { seed, products: chosen, raters: Object.fromEntries(RATERS.map((rater) => [rater, shuffled(chosen, random).map((id) => ({ id, final: random(2) === 0 ? "A" : "B" }))])) };
}

/** The final version uses no em-dash. Both sides are shown without, so that punctuation does not give a version away. */
const sameDashes = (text) => String(text ?? "").replace(/\s*\u2014\s*|\s+\u2013\s+/g, ", ").replace(/([.,;:!?]), /g, "$1 ");
const escape = (text) => text.replace(/[&<>"']/g, (one) => `&#${one.charCodeAt(0)};`);
const shown = (text) => escape(sameDashes(text));

function briefOf({ copy, hooks }) {
  const row = (name, text) => (text ? `<dt>${name}</dt><dd>${shown(text)}</dd>` : "");
  return `<dl>${row("Headline", copy.headline)}${row("Primary text", copy.primaryText)}${row("Description", copy.description)}${row("Button", copy.cta)}${hooks
    .map((hook, index) => `${row(`Hook ${index + 1}, on screen`, hook.on_screen_text)}${row("Its opening line", hook.primary_text_hook)}${row("What to film", hook.visual_cue)}`).join("")}</dl>`;
}

/** One rater's page. `pack` ties the saved ratings to the key. */
export function ratingPage({ plan, rater, pack, earlier, final, said }) {
  const find = (records, id) => records.find((record) => record.case_id === id && accepted(record));
  const scores = (place, side) => NAMES.map((name) => `<fieldset><legend>${escape(CRITERIA[name])}</legend>${[1, 2, 3, 4, 5]
    .map((score) => `<label><input type="radio" name="${place}.${side}.${name}" value="${score}">${score}</label>`).join("")}</fieldset>`).join("");
  const sections = plan.raters[rater].map(({ id, final: side }, index) => {
    const texts = { [side]: find(final, id), [side === "A" ? "B" : "A"]: find(earlier, id) };
    return `<section><h2>Product ${index + 1} of ${plan.products.length}</h2><h3>What the merchant says</h3><blockquote>${escape(said[id] ?? "").replace(/\n/g, "<br>")}</blockquote><div class="pair">${["A", "B"]
      .map((letter) => `<article><h3>Brief ${letter}</h3>${briefOf(texts[letter])}${scores(index + 1, letter)}</article>`).join("")}</div></section>`;
  }).join("\n");
  const total = plan.products.length * 2 * NAMES.length;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Brief rating, rater ${rater}</title>
<style>
:root{color-scheme:light}body{font:16px/1.5 system-ui,sans-serif;color:#1c1f23;background:#fff;margin:0 auto;max-width:76rem;padding:1.5rem 1.25rem 7rem}
section{border-top:2px solid #1c1f23;margin-top:3rem;padding-top:.5rem}blockquote{margin:0 0 1rem;padding:.75rem 1rem;background:#f1f3f5}
.pair{display:grid;gap:1.5rem;grid-template-columns:repeat(auto-fit,minmax(20rem,1fr))}article{border:1px solid #c5cad0;padding:0 1rem 1rem}
dt{font-size:.85rem;color:#50565d;margin-top:.6rem}dd{margin:0}fieldset{border:0;margin:.9rem 0 0;padding:0}legend{padding:0;font-size:.95rem}
label{display:inline-flex;align-items:center;gap:.3rem;padding:.35rem .9rem .35rem 0}input{width:1.15rem;height:1.15rem}
footer{position:fixed;inset:auto 0 0;background:#fff;border-top:1px solid #c5cad0;padding:.75rem 1.25rem;display:flex;gap:1rem;align-items:center;flex-wrap:wrap}
button{font:inherit;padding:.55rem 1.1rem;border:1px solid #1c1f23;background:#1c1f23;color:#fff;border-radius:.3rem;cursor:pointer}
</style></head><body>
<h1>Which brief is better?</h1>
<p>You see ${plan.products.length} invented products. For each one, two ads were written from what the merchant says. Score both from 1 (poor) to 5 (excellent) on each line.</p>
<p>Judge on your own: please do not compare notes with the other rater until both of you have finished. The two sides are mixed at random. You can stop and come back in the same browser. At the end, press the button and send back the file it saves.</p>
${sections}
<footer><button type="button" id="save">Save my ratings</button><span id="state" role="status"></span></footer>
<script>
const pack=${JSON.stringify(pack)},rater=${rater},total=${total},key="rating-"+pack+"-"+rater;
let scores={};try{scores=JSON.parse(localStorage.getItem(key)||"{}")}catch{}
const state=document.getElementById("state"),show=()=>{state.textContent=Object.keys(scores).length+" of "+total+" scores given"};
for(const [name,value] of Object.entries(scores)){const input=document.querySelector('input[name="'+name+'"][value="'+value+'"]');if(input)input.checked=true}
document.addEventListener("change",(event)=>{if(event.target.type!=="radio")return;scores[event.target.name]=Number(event.target.value);try{localStorage.setItem(key,JSON.stringify(scores))}catch{}show()});
document.getElementById("save").addEventListener("click",()=>{const missing=total-Object.keys(scores).length;
if(missing){const open=[...document.querySelectorAll("fieldset")].find((set)=>!set.querySelector("input:checked"));open.scrollIntoView({block:"center"});state.textContent=missing+" scores are still missing. This is the first one.";return}
const link=document.createElement("a");link.href=URL.createObjectURL(new Blob([JSON.stringify({pack,rater,scores})],{type:"application/json"}));link.download="ratings-"+rater+".json";link.click();state.textContent="Saved as ratings-"+rater+".json. Please send that file back."});
show();
</script></body></html>
`;
}

/** Krippendorff's alpha for ordinal scores by two people who both scored everything. 1 is full agreement, 0 is chance. */
export function agreement(pairs) {
  const counts = new Map();
  for (const score of pairs.flat()) counts.set(score, (counts.get(score) ?? 0) + 1);
  const values = [...counts.keys()].sort((a, b) => a - b);
  const distance = (a, b) => {
    const between = values.filter((value) => value >= Math.min(a, b) && value <= Math.max(a, b)).reduce((sum, value) => sum + counts.get(value), 0);
    return a === b ? 0 : (between - (counts.get(a) + counts.get(b)) / 2) ** 2;
  };
  const total = pairs.length * 2;
  const observed = pairs.reduce((sum, [a, b]) => sum + 2 * distance(a, b), 0) / total;
  const expected = values.flatMap((a) => values.map((b) => counts.get(a) * counts.get(b) * distance(a, b))).reduce((sum, one) => sum + one, 0) / (total * (total - 1));
  return expected === 0 ? null : Number((1 - observed / expected).toFixed(3));
}

const mean = (list) => list.reduce((sum, value) => sum + value, 0) / list.length;
const round = (value) => Number(value.toFixed(2));

/** Opens the key: what both raters thought of each version. Throws unless both files are complete and belong to this pack. */
export function ratingResult({ plan, pack, files }) {
  const scored = Object.fromEntries(RATERS.map((rater) => {
    const file = files.find((one) => one?.rater === rater);
    if (!file) throw new Error(`rater ${rater} has not finished`);
    if (file.pack !== pack) throw new Error(`rater ${rater}'s file belongs to another set of pages`);
    return [rater, new Map(plan.raters[rater].flatMap(({ id, final }, index) => NAMES.flatMap((name) => ["A", "B"].map((side) => {
      const score = file.scores?.[`${index + 1}.${side}.${name}`];
      if (!Number.isInteger(score) || score < 1 || score > 5) throw new Error(`rater ${rater} left product ${index + 1} unfinished`);
      return [`${id}|${name}|${side === final ? "final" : "earlier"}`, score];
    }))))];
  }));
  const of = (rater, name, version) => plan.products.map((id) => scored[rater].get(`${id}|${name}|${version}`));
  const both = (name, version) => RATERS.flatMap((rater) => of(rater, name, version));
  const compare = (names) => {
    const [earlier, final] = ["earlier", "final"].map((version) => mean(names.flatMap((name) => both(name, version))));
    const pairs = names.flatMap((name) => ["earlier", "final"].flatMap((version) => plan.products.map((id) => RATERS.map((rater) => scored[rater].get(`${id}|${name}|${version}`)))));
    return { earlier: round(earlier), final: round(final), difference: round(final - earlier), agreement: agreement(pairs) };
  };
  return {
    products: plan.products.length, seed: plan.seed, overall: compare(NAMES), criteria: Object.fromEntries(NAMES.map((name) => [name, compare([name])])),
    by_rater: Object.fromEntries(RATERS.map((rater) => [rater, Object.fromEntries(["earlier", "final"].map((version) => [version, round(mean(NAMES.flatMap((name) => of(rater, name, version))))]))])),
  };
}
