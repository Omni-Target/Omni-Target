import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
const shop = vi.hoisted(() => ({ state: "home", snapshot: null as unknown, data: { snapshotAt: null } }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/campaigns" }));
vi.mock("@/hooks/useShop", () => ({ useShop: () => shop }));
vi.mock("@/hooks/useCredits", () => ({ CREDITS_QUERY_KEY: ["credits"], useCredits: () => ({ credits: 5, isUnlimited: false }) }));
vi.mock("@/components/navigation/use-account", () => ({ useAccount: () => ({ userId: "u1" }) }));
import { type Brief, briefFromRows } from "@/components/briefs/brief-model";
import { ToastProvider } from "@/components/ui/toast";
import { resetRun } from "./live-run";
import { Studio } from "./studio";
import { useSavedRun } from "./use-saved-run";

const NOTICE = "Advertising this product is likely to lose you money. You can still have the brief: the decision is yours. No credit was charged.";
// A shop's first import: no order, no cost and no role is known yet.
const SHOP = { store: { name: "Board Co", currency: "USD", domain: "board.example", total_products: 1 }, orders: { order_count: null }, products: [{ id: "42", name: "Freeride", price: 90, in_stock: null, unit_cost: null, description: "A board." }], data_quality: { confirmed: { products: true, stock: false, orders: false, customers: false } } };
const SAVED = { campaignId: "c1", versionId: "v1", headline: "H", primaryText: "P", cta: "Shop Now", briefData: {} };
type Answer = (body: Record<string, unknown>) => Response;

describe("Brief Studio", () => {
  let root: Root, host: HTMLElement, asked: Array<{ path: string; body: Record<string, unknown> }>, answers: Record<string, Answer>, shown: string, before: number;
  const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((resolve) => setTimeout(resolve, 0)); });
  const button = (name: string) => { const found = [...document.querySelectorAll("button")].find((one) => one.textContent?.includes(name) || one.getAttribute("aria-label") === name); if (!found) throw new Error(`no button: ${name}`); return found; };
  const press = async (name: string) => { await act(async () => button(name).click()); await settle(); };
  const pressOnly = async (name: string) => { const found = [...document.querySelectorAll("button")].find((one) => one.textContent === name); if (!found) throw new Error(`no button: ${name}`); await act(async () => found.click()); await settle(); };
  const sent = (path = "/api/campaigns/generate") => asked.filter((one) => one.path === path).map(({ body }) => body);
  const show = async (brief?: Brief) => {
    await act(async () => root.render(<QueryClientProvider client={new QueryClient()}><ToastProvider><Studio brief={brief} /></ToastProvider></QueryClientProvider>));
    await settle();
  };
  const CLEAR = { outcome: "allowed", detail: null, title: "We found no Meta rule against this product", message: "", next: null, rules: [], required: [], permissions: [], conditions: [], unchecked: [], pictures: [], questions: [], answers: [], evidence_package_sha256: "e" };
  /** The check's result is shown before the writer starts, for as long as it takes to read it. */
  const written = async (name = "Write this ad") => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); try { await act(async () => button(name).click()); for (let i = 0; i < 6; i++) await act(async () => { await vi.advanceTimersByTimeAsync(1); }); shown = host.textContent ?? ""; before = sent().length; await act(async () => { await vi.advanceTimersByTimeAsync(3_000); }); } finally { vi.useRealTimers(); } await settle(); };
  const draft = () => sessionStorage.setItem("campaign_draft", JSON.stringify({ product_id: "42", product_name: "Freeride", product_description: "A board." }));

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
    shop.state = "arriving"; shop.snapshot = SHOP;
    asked = []; answers = { "/api/policy/eligibility": () => Response.json(CLEAR), "/api/store/products/42/refresh": () => Response.json({ product: "fresh", shop: "fresh", changed: false }) };
    vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
      asked.push({ path, body });
      return answers[path]?.(body) ?? Response.json({ code: "feature_not_enabled" }, { status: 503 });
    }));
    host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  });
  afterEach(async () => { await act(async () => root.unmount()); resetRun(); host.remove(); sessionStorage.clear(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

  it("writes during the first import, for a product whose orders and costs are not known yet, and opens the draft", async () => {
    answers["/api/campaigns/generate"] = () => Response.json(SAVED);
    draft();
    await show();
    expect(host.textContent).not.toMatch(/Gateway|0 first/);
    await written();
    expect(sent()).toEqual([expect.objectContaining({ productId: "42", brandName: "Board Co", merchantDescription: "A board.", campaignGoal: "Drive Website Sales" })]);
    expect(router.replace).toHaveBeenCalledWith("/campaigns/c1/studio");
  });

  it("asks before an ad that is likely to lose money, and sends the same request with the merchant's word", async () => {
    answers["/api/campaigns/generate"] = (body) => (body.expectedLossAccepted ? Response.json({ code: "model_timeout", error: "The AI did not respond in time.", charged: false }, { status: 503 }) : Response.json({ code: "expected_loss", message: NOTICE, charged: false }, { status: 409 }));
    draft();
    await show();
    await written();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(NOTICE);
    expect(sent()).toHaveLength(1);
    await press("Write the brief anyway");
    expect(sent()).toEqual([sent()[0], { ...sent()[0], expectedLossAccepted: true }]);
    expect(host.textContent).toContain("The ad wasn’t written");
  });

  it("corrects a balance that was out of date when the server says that there are no credits", async () => {
    answers["/api/campaigns/generate"] = () => Response.json({ error: "no_credits" }, { status: 402 });
    draft();
    const client = new QueryClient(), Shell = () => { useSavedRun(); return <Studio />; };
    client.setQueryData(["credits"], { credits_balance: 7, is_unlimited: false, unlimited_until: null, shop: "board.myshopify.com" });
    await act(async () => root.render(<QueryClientProvider client={client}><ToastProvider><Shell /></ToastProvider></QueryClientProvider>));
    await settle();
    await written();
    expect(host.textContent).toContain("You have no credits left");
    expect(client.getQueryData(["credits"])).toMatchObject({ credits_balance: 0 });
  });

  // META_POLICY_GATE_PAUSED: pre-generation Meta policy check in Studio.start() is temporarily commented out.
  it.skip("checks Meta's rules first, with the product as Shopify has it now, and shows the result before a word is written", async () => {
    answers["/api/campaigns/generate"] = () => Response.json(SAVED);
    draft();
    await show();
    await written();
    expect(shown).toContain("We found no Meta rule against this product");
    expect(before).toBe(0);
    expect(asked.map((one) => one.path).filter((path) => /refresh|eligibility|generate/.test(path))).toEqual(["/api/store/products/42/refresh", "/api/policy/eligibility", "/api/campaigns/generate"]);
  });

  // META_POLICY_GATE_PAUSED
  it.skip.each([["missing_category", "This product has no category in Shopify"], ["needs_answer", "We need to know more about this product"], ["prohibited", "Meta doesn't allow ads for this product"]])("writes nothing for a product that ends in %s, and shows why", async (outcome, title) => {
    answers["/api/policy/eligibility"] = () => Response.json({ ...CLEAR, outcome, title });
    draft();
    await show();
    await written();
    expect(sent()).toEqual([]);
    expect(host.textContent).toContain(title);
  });

  // META_POLICY_GATE_PAUSED
  it.skip("writes nothing where the check is switched off", async () => {
    answers["/api/policy/eligibility"] = () => Response.json({ code: "feature_not_enabled" }, { status: 503 });
    draft();
    await show();
    await written();
    expect(sent()).toEqual([]);
    expect(host.textContent).toContain("The Meta check is switched off here");
  });

  // META_POLICY_GATE_PAUSED
  it.skip("writes nothing when Meta's rules could not be checked", async () => {
    answers["/api/policy/eligibility"] = () => Response.json({ code: "internal_error" }, { status: 500 });
    draft();
    await show();
    await press("Write this ad");
    expect(sent()).toEqual([]);
    expect(host.textContent).toContain("Nothing was written and no credit was used.");
  });

  const campaign = { id: "c1", brand_name: "Board Co", product_name: "Freeride", campaign_goal: "Drive Website Sales", headline: null, primary_text: null, description: null, cta: null, copywriter_note: null, brief_data: null, status: "draft", created_at: "2026-12-01", updated_at: "2026-12-01" };
  const saved = (data: Record<string, unknown> = {}) => briefFromRows(campaign, [{ id: "v1", attempt_number: 1, headline: "Ride on", primary_text: "Glides on ice.", description: "", cta: "Shop Now", copywriter_note: null, is_selected: false, brief_data: { aiInsights: { creative_hooks: [{ angle: "A", on_screen_text: "Go.", primary_text_hook: "Look.", visual_cue: "Snow." }] }, creativeRules: { eligibleCtas: ["Shop Now", "Learn More"] }, ...data } }]);

  it("keeps an ad with an open question about its photo from being copied or finished, while the full brief can be read", async () => {
    await show(saved({ corrections: { read: { version: 2, photo: true, removed: [], doubts: [{ line: "primaryText", quote: "Glides on ice", kind: "contradicts_photo", certain: "no", why: "It shows a skateboard." }] } } }));
    expect(host.textContent).toContain("1 line needs your answer");
    expect(host.textContent).toContain("It shows a skateboard.");
    expect(() => button("Copy the ad text")).toThrow();
    expect(() => button("Finish this brief")).toThrow();
    expect(host.querySelector('a[href^="/campaigns/c1/full?version=v1"]')).not.toBeNull();
  });

  it("takes back a choice that could not be saved, and says so", async () => {
    answers["/api/campaigns/c1"] = () => Response.json({ error: "x" }, { status: 500 });
    await show(saved());
    await press("Words on the button: Shop Now. Change");
    await press("Learn More");
    expect(sent("/api/campaigns/c1")).toHaveLength(1);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("your brief is as it was");
    expect(() => button("Words on the button: Shop Now. Change")).not.toThrow();
  });

  it("asks for another version of the same brief, and the server takes the product and the notes from it", async () => {
    answers["/api/campaigns/generate"] = () => Response.json({ ...SAVED, versionId: "v2", headline: "Ride further" });
    await show(saved());
    await press("Write another version, free");
    await press("Write this version");
    expect(sent()).toEqual([expect.objectContaining({ campaignId: "c1", isRegeneration: true })]);
    expect(sent()[0]).not.toHaveProperty("productId");
    expect(host.textContent).toContain("Version 2 is ready");
    expect(host.textContent).toContain("Ride further");
  });

  const type = async (label: string, text: string) => {
    const box = [...document.querySelectorAll("label")].find((one) => one.textContent === label), area = box && document.getElementById(box.htmlFor) as HTMLTextAreaElement | null;
    if (!area) throw new Error(`no field: ${label}`);
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, text); area.dispatchEvent(new Event("input", { bubbles: true })); });
  };
  const line = (headline: string) => Response.json({ ok: true, saved: { copy: { headline, primaryText: "Glides on ice.", description: "", copywriterNote: null }, creative_hooks: [], line_edits: { edits: [{}] } } });

  it("saves one line in the merchant's own words, and asks for nothing else", async () => {
    answers["/api/campaigns/c1/lines"] = () => line("Down you go");
    await show(saved());
    await press("Ride on. Change the headline");
    await type("Your words for the headline", "Down you go");
    await pressOnly("Save");
    expect(sent("/api/campaigns/c1/lines")).toEqual([{ versionId: "v1", field: "headline", before: "Ride on", text: "Down you go" }]);
    expect(sent()).toEqual([]);
    expect(() => button("Down you go. Change the headline")).not.toThrow();
  });

  it("keeps the merchant's words in the line when they are refused, and says why", async () => {
    answers["/api/campaigns/c1/lines"] = () => Response.json({ code: "wording_refused", messages: ["“organic” needs proof."] }, { status: 422 });
    await show(saved());
    await press("Ride on. Change the headline");
    await type("Your words for the headline", "Organic boards");
    await pressOnly("Save");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("“organic” needs proof.");
    expect(host.querySelector("textarea")?.value).toBe("Organic boards");
    await press("Cancel");
    expect(() => button("Ride on. Change the headline")).not.toThrow();
  });

  it("puts the writer's words in the editor, counts them for the brief, and saves nothing until the merchant does", async () => {
    let asks = 0;
    answers["/api/campaigns/c1/lines/rewrite"] = () => (++asks === 2 ? Response.json({ code: "nothing_fits", error: "The writer found nothing better." }, { status: 422 }) : Response.json({ ok: true, text: "Ride", line_rewrites: { version: 1, asked: Array.from({ length: asks === 1 ? 2 : 3 }, () => ({})) } }));
    answers["/api/campaigns/c1/lines"] = () => line("Ride");
    await show(saved());
    await press("Ride on. Change the headline");
    expect(host.textContent).toContain("3 free rewrites left for this brief");
    await pressOnly("Shorter");
    expect(sent("/api/campaigns/c1/lines/rewrite")).toEqual([{ versionId: "v1", field: "headline", before: "Ride on", text: "Ride on", how: "shorter" }]);
    expect(host.querySelector("textarea")?.value).toBe("Ride");
    expect(host.textContent).toContain("1 free rewrite left for this brief");
    expect(sent("/api/campaigns/c1/lines")).toEqual([]);
    await pressOnly("Undo");
    expect(host.querySelector("textarea")?.value).toBe("Ride on");
    await pressOnly("Warmer");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("nothing better");
    expect([host.querySelector("textarea")?.value, host.textContent?.includes("1 free rewrite left")]).toEqual(["Ride on", true]);
    await pressOnly("Another try");
    expect(host.textContent).toContain("You’ve used the free rewrites for this brief. Your own words are always free.");
    expect(() => button("Warmer")).toThrow();
    await pressOnly("Save");
    expect(sent("/api/campaigns/c1/lines")).toEqual([{ versionId: "v1", field: "headline", before: "Ride on", text: "Ride" }]);
  });

  it("lets a line be changed while the ad is still being written, and saves it as soon as there is an ad", async () => {
    let feed!: ReadableStreamDefaultController<Uint8Array>;
    const tell = (event: unknown) => act(async () => { feed.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`)); await new Promise((resolve) => setTimeout(resolve, 0)); });
    answers["/api/campaigns/generate"] = () => new Response(new ReadableStream({ start: (controller) => { feed = controller; } }), { headers: { "Content-Type": "text/event-stream" } });
    answers["/api/campaigns/c1/lines"] = () => line("Down you go");
    draft();
    await show();
    await written();
    await tell({ type: "section.started", section: "headline", text: "Ri" });
    expect(() => button("Change the headline")).toThrow(); // still being written
    await tell({ type: "section.drafted", section: "headline", text: "Ride on" });
    await press("Ride on. Change the headline");
    await type("Your words for the headline", "Down you go");
    await pressOnly("Save");
    expect(host.textContent).toContain("Your words");
    expect(sent("/api/campaigns/c1/lines")).toEqual([]);
    await tell({ type: "generation.saved", result: SAVED }); await act(async () => feed.close()); await settle();
    expect(router.replace).toHaveBeenCalledWith("/campaigns/c1/studio");
    await show(saved());
    expect(sent("/api/campaigns/c1/lines")).toEqual([{ versionId: "v1", field: "headline", before: "Ride on", text: "Down you go" }]);
    expect(host.textContent).toContain("Down you go");
    await show(saved()); // once
    expect(sent("/api/campaigns/c1/lines")).toHaveLength(1);
  });
});
