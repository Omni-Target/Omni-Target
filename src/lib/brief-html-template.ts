import fs from "fs";
import path from "path";
import { partsOfSale } from "@/components/products/drawings";
import { dotsOf } from "@/components/products/product-view";
import { fetchSafeImage } from "@/lib/safe-image-fetch";
import type { BriefPDFParams } from "./brief-pdf-types";
import { money as amountOf } from "./currency";
import { type FullBrief, fullBriefOf, type Said, shopLines } from "./full-brief";
import type { CheckLook } from "./readiness-words";

/**
 * The brief as pages to print (Claude Design, file 05 W1 to W4): the companion of the full brief in the app. Both draw lib/full-brief, so
 * the file says what the page says. The preview, the browser's print and the download are this same document.
 */
function esc(text: string | null | undefined): string {
  return (text ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Only http(s) links may be rendered as hrefs (blocks javascript:/data: URLs). */
function safeHttpUrl(value: string | null): string | null {
  try { return value && /^https?:$/.test(new URL(value).protocol) ? value : null; } catch { return null; }
}

/**
 * Document-level CSP (SEC-06). The document uses only inline styles and data: fonts and images, so scripts, requests, forms and base changes
 * are all denied, in the preview's iframe and in the headless Chromium alike.
 */
const CSP = "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

const read = (...parts: string[]) => { try { return fs.readFileSync(path.join(process.cwd(), "public", ...parts)).toString("base64"); } catch { return ""; } };
const LATIN = "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";
const EXTENDED = "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF";
const face = (family: string, weight: string, file: string, range: string) => { const font = read("fonts", file); return font ? `@font-face{font-family:'${family}';font-weight:${weight};src:url(data:font/woff2;base64,${font}) format('woff2');unicode-range:${range}}` : ""; };
const fonts = () => [face("Geist", "100 900", "geist-latin.woff2", LATIN), face("Geist", "100 900", "geist-latin-ext.woff2", EXTENDED), face("Outfit", "600", "outfit-600-latin.woff2", LATIN), face("Outfit", "600", "outfit-600-latin-ext.woff2", EXTENDED)].join("\n");

/** A picture as part of the document. Its type comes from a remote server and is written into an attribute: only known picture types are. */
async function embedded(url: string | null | undefined): Promise<string | null> {
  if (!url) return null;
  try {
    const answer = await fetchSafeImage(url), type = (answer.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    return answer.ok && /^image\/(png|jpe?g|gif|webp|avif)$/.test(type) ? `data:${type};base64,${Buffer.from(await answer.arrayBuffer()).toString("base64")}` : null;
  } catch { return null; }
}

const icon = (inside: string, colour: string, size = 20) => `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${colour}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inside}</svg>`;
const DASHED = '<circle cx="12" cy="12" r="10" stroke-dasharray="4 3.85"/>';
const LOOKS: Record<CheckLook, { ground: string; mark: string }> = {
  pass: { ground: "pass", mark: icon('<circle cx="12" cy="12" r="10"/><path d="m16 9-5.5 5.5L8 12"/>', "#1e7b4a", 22) },
  attention: { ground: "caution", mark: icon('<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>', "#775000", 22) },
  fail: { ground: "stop", mark: icon('<circle cx="12" cy="12" r="10"/><path d="M4.929 4.929 19.07 19.071"/>', "#b3261e", 22) }, unknown: { ground: "gap", mark: icon(DASHED, "#6c707e", 22) },
};
const BAR: Record<string, string> = { "Product cost": "#d8d7de", Delivery: "#c3c2cc", "Payment fees": "#a9a8b5", "Discounts, refunds and tax": "#bdb9c9", "What you’d keep": "#0b7a83", "What you’d lose": "#f2b705", "Yours at most": "#b3dcde" };

const row = (name: string, value: string, note?: string | null) => `<div class="row"><dt>${esc(name)}</dt><dd><div>${value}</div>${note ? `<div class="note">${note}</div>` : ""}</dd></div>`;
const gap = (title: string, text: string) => `<div class="card gap">${LOOKS.unknown.mark}<div><p class="strong">${esc(title)}</p>${text ? `<p class="note">${esc(text)}</p>` : ""}</div></div>`;
const bullets = (items: readonly string[]) => `<ul class="bullets">${items.map((item) => `<li>${esc(item)}</li>`).join("")}</ul>`;
const chips = (items: readonly string[], look = "") => `<div class="chips">${items.map((item) => `<span class="chip ${look}">${esc(item)}</span>`).join("")}</div>`;
const answer = (name: string, said: Said, more = "") => (said.known ? row(name, `<span class="strong">${esc(said.text)}</span>${more}`, said.note && esc(said.note)) : `<div class="row">${gap(said.title, said.note)}</div>`);
const part = (title: string, inside: string, lead = "", whole = false) => `<section class="part${whole ? " whole" : ""}"><h2>${esc(title)}</h2>${lead ? `<p class="lead">${esc(lead)}</p>` : ""}${inside}</section>`;

function cover(brief: FullBrief, picture: string | null, video: boolean): string {
  const { ad, who, money } = brief, length = ad.main.join("").length, url = safeHttpUrl(brief.url);
  const fact = (name: string, value: string, note = "") => `<div class="fact"><p class="small">${esc(name)}</p><p class="value">${esc(value)}</p>${note ? `<p class="small">${esc(note)}</p>` : ""}</div>`;
  // A long text takes the picture's room, so that the whole ad stays on the first page.
  const shown = length > 900 ? "" : picture ? `<img class="picture${length > 420 ? " low" : ""}" src="${picture}" alt="">` : video ? `<div class="picture low empty">Your video goes here</div>` : "";
  return `<section class="sheet cover">
  <div class="stage"><div class="title"><p class="over">Ad brief</p><h1>${esc(brief.product)}</h1><p>For ${esc(brief.brand)}${brief.price ? `. ${esc(brief.price)}` : ""}</p><p>Written ${esc(brief.written)}</p>${url ? `<p><a href="${esc(url)}" target="_blank" rel="noopener noreferrer">See the product’s page</a></p>` : ""}</div>
    <div class="standing"><article class="ad${length > 420 ? " dense" : ""}"><div class="by"><span class="round">${esc((brief.brand.trim()[0] ?? "?").toUpperCase())}</span><div><p class="strong">${esc(brief.brand)}</p><p class="small">Sponsored</p></div></div>
      <div class="main">${ad.main.map((line) => `<p>${esc(line)}</p>`).join("")}</div>${shown}<div class="foot"><div><p class="headline">${esc(ad.headline)}</p>${ad.description ? `<p class="small">${esc(ad.description)}</p>` : ""}</div>${ad.button ? `<span class="button">${esc(ad.button)}</span>` : ""}</div></article></div>
  </div><div class="plinth"></div>
  <div class="facts"><div class="four">${fact("Age", who.age.known ? who.age.text : "Not known", who.gender ?? "")}${fact("Place", who.place.known ? who.place.text : "Not known")}${fact("Test", money.total ?? money.daily ?? "No amount yet", money.total && money.daily ? `${money.days} days, ${money.daily} a day` : money.total ? `${money.days} days` : "")}${fact("Goal", brief.ad.goal)}</div>
    <div class="fact"><p class="small">Interests, as suggestions</p>${who.interests.length ? chips(who.interests, "lagoon") : `<p class="value">None</p>`}</div></div>
</section>`;
}

function words(brief: FullBrief): string {
  const { ad, openings } = brief, colours = ["#080a12", "#06474d", "#a84300"];
  return `<section class="sheet"><h1>${openings.length === 3 ? "Three ways to open" : openings.length ? "How to open" : "About this ad"}</h1>${openings.length ? `<p class="lead">The first three seconds matter most. Film one of these, or all of them.</p>` : ""}
  ${openings.length ? openings.map((one, i) => `<div class="opening"><div class="screen" style="background:${colours[i % 3]}"><span>0 to 3 s</span><b>${esc(one.screen)}</b></div><div class="how"><p class="note">${esc(one.angle)}</p><h2>“${esc(one.first)}”</h2><p class="label">What to film</p><p>${esc(one.film)}</p><p class="label">Words on the screen</p><p>${esc(one.screen)}</p></div></div>`).join("") : gap("This brief has no openings", "The ones we wrote didn’t pass our checks, so we left them out.")}
  <dl class="rows">${ad.button ? row("Button", `<span class="strong">${esc(ad.button)}</span>`, ad.allowed.length > 1 ? `These suit this product: ${esc(ad.allowed.join(", "))}.` : null) : ""}${ad.offer ? row("Offer", esc(ad.offer)) : ""}${ad.note ? row("Copywriter’s note", esc(ad.note)) : ""}</dl></section>`;
}

function saleBar(money: FullBrief["money"]): string {
  const { sale } = money;
  if (!sale || sale.product === null || (sale.kept === null && !((sale.at_most ?? 0) > 0))) return "";
  const { all, total } = partsOfSale(sale), said = (one: (typeof all)[number]) => one.shown ?? amountOf(one.amount, sale.currency);
  return `<div class="keep"><h3>Where the money of one sale goes</h3><div class="bar">${all.filter((one) => one.amount > 0).map((one) => `<span style="flex-grow:${Math.max(one.amount, total * 0.03).toFixed(3)};background:${BAR[one.name] ?? "#c3c2cc"};color:${one.name === "What you’d keep" && !sale.loses ? "#fff" : "#080a12"}">${one.amount / total > 0.13 ? esc(said(one)) : ""}</span>`).join("")}</div>
  <div class="key">${all.map((one) => `<div><i style="background:${BAR[one.name] ?? "#c3c2cc"}"></i><span class="small">${esc(one.name)}</span><b>${esc(said(one))}</b></div>`).join("")}</div></div>`;
}

function plan(brief: FullBrief): string {
  const { who, money, setup } = brief, given = money.total !== null || money.daily !== null;
  const amounts = [["In total", money.total], ["A day", money.daily], [money.kept?.atMost ? "Left from a sale before ads, at most" : "Left from a sale before ads", money.kept?.amount ?? null]].filter((one): one is [string, string] => one[1] !== null);
  const strip = given && money.total ? `<div class="keep"><div class="days">${Array.from({ length: money.days }, (_, i) => `<span class="${i < 3 ? "wait" : ""}">${i + 1}</span>`).join("")}</div><div class="ends"><span>Days 1 to 3: change nothing</span><span>Day ${money.days}: read the result</span></div></div>` : "";
  return `<section class="sheet"><h1>Who sees it, and what it may cost</h1>
  ${part("Who sees it", `<dl class="rows">${answer("Age", who.age)}${who.gender ? row("Gender", `<span class="strong">${esc(who.gender)}</span>`) : ""}${answer("Place", who.place, who.spots.length ? chips(who.spots) : "")}${who.abroad.length ? row("Buyers abroad", bullets(who.abroad)) : ""}${who.from ? row("Where they come from", esc(who.from.text), who.from.rows.length ? bullets(who.from.rows) : null) : ""}${
    who.interests.length ? row("Interests", chips(who.interests, "lagoon"), esc(who.interestsNote)) : `<div class="row">${gap("This brief has no interests", who.noInterests)}</div>`}</dl>`)}
  ${part("Money and test", `${money.warning ? `<div class="card caution">${LOOKS.attention.mark}<div><p class="strong">${esc(money.warning.title)}</p><p>${esc(money.warning.text)}</p></div></div>` : ""}
    ${given ? `<div class="amounts">${amounts.map(([name, value], i) => `<div class="${i === 2 || name.startsWith("Left") ? "lagoon" : ""}"><p class="note">${esc(name)}</p><p class="big">${esc(value)}</p></div>`).join("")}</div><p class="strong">${esc(money.heading)}</p><p>${esc(money.explanation)}</p>` : gap(money.heading, money.explanation)}${strip}${saleBar(money)}
    <dl class="rows">${money.kind ? row("Why this advice", `<span class="strong">${esc(money.kind.title)}</span>`, esc(money.kind.text)) : ""}${money.basedOn.length ? row("Based on", bullets(money.basedOn)) : ""}${money.notKnown.length ? row("Not known", bullets(money.notKnown)) : ""}${money.improves.length ? row("What would help", bullets(money.improves)) : ""}${row("When to start", esc(money.when.text), esc(money.when.note))}
    ${money.figures.length ? row("All the figures", `<table>${money.figures.map(([name, value]) => `<tr><td>${esc(name)}</td><td>${esc(value)}</td></tr>`).join("")}</table>`) : ""}</dl>`)}
  ${part("Set it up in Meta Ads Manager", `<ol class="steps">${setup.steps.map((step, i) => `<li><b class="n">${i + 1}</b><b>${esc(step.title)}</b><span>${esc(step.text)}</span></li>`).join("")}</ol><dl class="rows">${setup.rows.map((one) => row(one.label, esc(one.text), one.note && esc(one.note))).join("")}</dl>`)}</section>`;
}

function field(buyers: NonNullable<FullBrief["why"]["buyers"]>): string {
  const { dots, columns } = dotsOf(buyers, 70), step = 9, rows = Math.ceil(dots.all / columns);
  const line = (from: number, to: number, colour: string) => {
    let d = "";
    for (let at = Math.floor(from / columns); at * columns < to; at++) { const start = Math.max(from, at * columns), end = Math.min(to, (at + 1) * columns); if (end > start) d += `M${(start - at * columns) * step + 4.5} ${at * step + 4.5}h${((end - start - 1) * step + 0.01).toFixed(2)}`; }
    return d ? `<path d="${d}" stroke="${colour}" stroke-width="6.5" stroke-linecap="round" stroke-dasharray="0 ${step}"/>` : "";
  };
  return `<svg class="field" viewBox="0 0 ${columns * step} ${rows * step}" fill="none" style="max-width:${columns * 14}px" aria-hidden="true">${line(0, dots.back, "#06474d")}${line(dots.back, dots.first, "#3fa7ae")}${line(dots.first, dots.all, "#d8d7de")}</svg>`;
}

const GATE = '<path d="M7 28V13M3 28h8"/><circle cx="7" cy="13" r="2.4" fill="#080a12"/>';
const GATES = { open: '<path d="M7 13L20 3.5M17 28h12"/>', conditions: '<path d="M7 13L25 5M19 8v5M17 28h12"/><rect x="15.5" y="13" width="7" height="7" rx="1.5"/>', unknown: '<path d="M12 13h2M17 13h2M22 13h2M27 13h1M17 28h12"/>' } as const;
function around({ checks, why, after }: FullBrief): string {
  return `<section class="sheet"><h1>Before and after</h1><p class="lead">Here’s what we checked, and how to read the result.</p>
  <div class="cards">${shopLines(checks.shop).map((line) => `<div class="card ${LOOKS[line.look].ground}">${LOOKS[line.look].mark}<div><p class="strong">${esc(line.title)}</p>${line.text ? `<p>${esc(line.text)}</p>` : ""}</div></div>`).join("")}</div>
  <div class="gate"><svg width="50" height="50" viewBox="0 0 32 32" fill="none" stroke="#080a12" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${GATE}${GATES[checks.meta.look]}</svg><div><p class="strong">${esc(checks.meta.title)}</p><p class="note">${esc(checks.meta.text)}</p></div></div>
  <dl class="rows">${checks.points.length ? row("Points to look at", bullets(checks.points)) : ""}${checks.leftOut.length ? row("Left out of this ad", bullets(checks.leftOut)) : ""}${checks.more.length ? row("Good to know", bullets(checks.more)) : ""}</dl>
  ${part("Why this product", `<p>${esc(why.text)}</p>${why.buyers && why.buyers.first > 0 ? field(why.buyers) : ""}${why.note ? `<p class="note">${esc(why.note)}</p>` : ""}`)}
  ${part("After the test", `<dl class="rows">${after.map((one) => row(one.title, esc(one.text))).join("")}</dl>`, "Give Meta 48 to 72 hours before you change anything.", true)}</section>`;
}

const STYLE = (logo: string, foot: string) => `
*{box-sizing:border-box;margin:0;padding:0}
@page{size:A4;margin:52px 56px 72px;@bottom-left{content:${logo ? `url("${logo}")` : `"Omnitarget"`};vertical-align:middle}@bottom-center{content:"${foot}";font:400 11px Geist,sans-serif;color:#525665}@bottom-right{content:counter(page) " of " counter(pages);font:400 11px Geist,sans-serif;color:#525665}}
@page cover{margin:0;@bottom-left{content:none}@bottom-center{content:none}@bottom-right{content:none}}
html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font:400 14px/21px Geist,system-ui,sans-serif;color:#080a12;background:#fff;overflow-wrap:anywhere}
h1,h2,h3,.big,.value,.headline,.screen b{font-family:Outfit,Geist,sans-serif;font-weight:600;letter-spacing:-.01em;text-wrap:balance}
h1{font-size:38px;line-height:44px;letter-spacing:-.02em}h2{font-size:24px;line-height:30px}h3{font:600 14px/20px Geist,sans-serif;margin-bottom:10px}
a{color:inherit;text-underline-offset:3px}
.strong{font-weight:600}.small{font-size:12px;line-height:17px;color:#525665}.note,.lead{color:#525665}.lead{font-size:15px;line-height:22px;margin-top:6px}.label{font-size:12px;line-height:18px;font-weight:600;color:#525665;margin-top:10px}
.sheet{break-before:page}.cover{break-before:auto;page:cover;display:flex;flex-direction:column;min-height:1122px}
.stage{background:#fff4eb;flex:1;display:flex;gap:40px;padding:56px 56px 0}.title{flex:1;display:flex;flex-direction:column;gap:8px;font-size:15px}.title h1{font-size:46px;line-height:50px;margin-bottom:8px}.over{color:#a84300;font-weight:600}
.standing{width:340px;display:flex;align-items:flex-end}.plinth{height:56px;background:#ff6a00;flex:none}
.ad{width:100%;background:#fff;border-radius:20px 20px 0 0;overflow:hidden;box-shadow:0 0 0 1px rgba(8,10,18,.06)}.by{display:flex;gap:10px;align-items:center;padding:14px 16px 8px}.round{width:36px;height:36px;border-radius:50%;background:#080a12;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:600}
.main{padding:2px 16px 12px;display:flex;flex-direction:column;gap:8px}.dense .main{font-size:12.5px;line-height:18px;gap:6px}.picture{display:block;width:100%;height:340px;object-fit:contain;background:#fff4eb}.picture.low{height:220px}.empty{display:flex;align-items:center;justify-content:center;color:#525665;border-block:1px dashed #6c707e}
.foot{display:flex;gap:12px;align-items:center;justify-content:space-between;background:#f5f4f6;padding:12px 14px 14px 16px}.headline{font-size:16px;line-height:21px}.button{flex:none;background:#d8d7de;border-radius:8px;padding:9px 13px;font-weight:600;font-size:13px}
.facts{padding:30px 56px 44px;display:flex;flex-direction:column;gap:18px}.four{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:24px}.fact{border-top:1px solid #ddd;padding-top:12px}.value{font-size:19px;line-height:25px}.fact .chips{margin-top:6px}
.chips{display:flex;flex-wrap:wrap;gap:6px}.row .strong+.chips{margin-top:8px}.chip{background:#ecebef;border-radius:99px;padding:3px 11px;font-size:13px;line-height:20px;font-weight:600}.chip.lagoon{background:#d8edef;color:#06474d}
.opening{display:flex;gap:24px;margin-top:20px;min-height:216px;break-inside:avoid}.screen{width:178px;flex:none;border-radius:18px;padding:16px;color:#fff;display:flex;flex-direction:column;justify-content:space-between;gap:24px;font-size:12px}.screen b{font-size:21px;line-height:26px}.how{flex:1;padding:4px 0 18px;border-bottom:1px solid #ddd}.how h2{margin-top:2px}
.part{margin-top:34px}.part h2{break-after:avoid;margin-bottom:10px}.whole,.steps{break-inside:avoid}.part .lead{margin:-6px 0 10px}
.rows{margin-top:12px}.row{display:flex;gap:20px;padding:12px 0;border-top:1px solid #ddd;break-inside:avoid}.row dt{width:140px;flex:none;color:#525665}.row dd{flex:1;min-width:0}.row .note{margin-top:3px;font-size:13px;line-height:19px}.row>.card{width:100%;margin:0}
.bullets{list-style:none}.bullets li{position:relative;padding-left:15px}.bullets li+li{margin-top:5px}.bullets li::before{content:"";position:absolute;left:0;top:8px;width:5px;height:5px;border-radius:50%;background:#6c707e}
.card{display:flex;gap:14px;border-radius:16px;padding:14px 18px;margin-top:12px;break-inside:avoid}.icon{flex:none}.pass{background:#e7f4eb}.caution{background:#fff6d9}.stop{background:#fdedeb}.gap{border:1px dashed #6c707e}.cards{margin-top:20px}
.amounts{display:grid;grid-template-columns:repeat(auto-fit,minmax(0,1fr));grid-auto-flow:column;gap:16px;margin:14px 0 16px;break-inside:avoid}.amounts>div{background:#f5f4f6;border-radius:18px;padding:16px 18px}.amounts>.lagoon{background:#d8edef}.big{font-size:32px;line-height:40px}
.keep{margin-top:20px;break-inside:avoid}.bar{display:flex;gap:3px;height:52px;border-radius:12px;overflow:hidden}.bar span{flex-basis:0;display:flex;align-items:center;justify-content:center;font:600 16px Outfit,sans-serif;white-space:nowrap}.key{display:flex;flex-wrap:wrap;gap:10px 22px;margin-top:12px}.key>div{display:grid;grid-template-columns:14px auto;align-items:center}.key i{width:10px;height:10px;border-radius:3px}.key b{grid-column:2}
.days{display:flex;gap:3px;height:32px}.days span{flex:1;border-radius:4px;background:#0b7a83;color:#fff;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:600}.days .wait{background:#fff6d9;color:#775000}.ends{display:flex;justify-content:space-between;margin-top:6px;font-size:13px;color:#06474d}.ends span:first-child{color:#775000}
.steps{list-style:none}.steps li{display:grid;grid-template-columns:18px 88px 1fr;gap:16px;padding:12px 0;border-top:1px solid #ddd;break-inside:avoid}.n{color:#525665}.gate{display:flex;gap:18px;align-items:center;margin-top:22px;break-inside:avoid}.gate svg{flex:none}
table{width:100%;border-collapse:collapse}td{padding:4px 0;vertical-align:top}td:last-child{text-align:right;font-weight:600;padding-left:20px;font-variant-numeric:tabular-nums}tr+tr td{border-top:1px solid #ecebef}.field{display:block;width:100%;margin:14px 0 10px}
@media screen{body{background:#ecebef;padding:24px 16px}.sheet{width:794px;max-width:100%;margin:0 auto 24px;background:#fff;padding:56px 56px 64px;box-shadow:0 8px 28px rgba(8,10,18,.12);border-radius:4px;overflow:hidden}.sheet.cover{padding:0}}
@media screen and (max-width:640px){body{padding:16px 12px}h1{font-size:28px;line-height:34px}.sheet{padding:28px 20px 32px}.sheet.cover{min-height:0}.stage{flex-direction:column;gap:24px;padding:28px 20px 0}.title h1{font-size:32px;line-height:37px}.standing{width:100%}.picture{height:280px}.facts{padding:24px 20px}.four{grid-template-columns:1fr 1fr}.opening{flex-direction:column;gap:12px}.screen{width:100%;min-height:110px}.row{flex-direction:column;gap:2px}.row dt{width:auto}.steps li{grid-template-columns:18px 1fr;gap:2px 12px}.steps span{grid-column:2}.amounts{grid-auto-flow:row}}
`;

export async function buildBriefHTML(params: BriefPDFParams): Promise<string> {
  const brief = fullBriefOf(params), video = /\.(mp4|mov|webm|m4v)(\?|$)/i.test(params.adPicture ?? "");
  const picture = await embedded(video ? null : params.adPicture ?? brief.picture), logo = read("brand", "logo", "omnitarget-logo-horizontal-color.svg");
  // A margin box draws a picture in its own size, so the drawing itself is given the size it has at the foot of a page.
  const mark = logo ? `data:image/svg+xml;base64,${Buffer.from(Buffer.from(logo, "base64").toString("utf8").replace(/width="[\d.]+" height="[\d.]+"/, 'width="101" height="22"')).toString("base64")}` : "";
  // Inside a CSS string, anything but plain letters and digits is written as its number.
  const foot = `${brief.product.slice(0, 60)}, ${brief.written}`.replace(/[^A-Za-z0-9 ,.]/gu, (sign) => `\\${sign.codePointAt(0)!.toString(16)} `);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(brief.product)}, ad brief</title>
<style>${fonts()}${STYLE(mark, foot)}</style>
</head>
<body>
${cover(brief, picture, video)}
${words(brief)}
${plan(brief)}
${around(brief)}
</body>
</html>`;
}
