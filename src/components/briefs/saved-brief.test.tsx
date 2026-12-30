import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TSHIRT_COPY, TSHIRT_HOOKS, WAISTBAND_SENTENCE } from "@/modules/creative/__fixtures__/tshirt";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/campaigns/c-1" }));
vi.mock("@/hooks/useShop", () => ({ useShop: () => ({ state: "home", snapshot: null, data: { snapshotAt: null } }) }));
vi.mock("@/components/navigation/use-account", () => ({ useAccount: () => ({ userId: "u1" }) }));
import { ToastProvider } from "@/components/ui/toast";
import { briefFromRows, openAt } from "./brief-model";
import { FullBriefPage } from "./full-brief";
import { ConditionList, PhotoQuestions } from "./parts";
import { SavedBrief } from "./saved-brief";
import { useBrief } from "./use-brief";

/** A saved brief while something about it is still open (owner decisions D24 and RA-5): it can always be read, and leaves the app in no way. */
const FINDING = { line: "primaryText", quote: "Your tee meets your waistband", kind: "contradicts_photo", certain: "no", why: "The photo shows bare skin." };
const CHECK = "Nothing in the ad makes people feel bad about their body.";
const campaign = { id: "c-1", status: "draft", media_url: "https://cdn.example.com/tee.jpg", brand_name: "Shop", product_name: "Tee", campaign_goal: "Drive Website Sales", headline: null, primary_text: null, description: null, cta: null, copywriter_note: null, brief_data: null, created_at: "2026-12-01T10:00:00.000Z" };
const row = (id: string, doubts: unknown[] = [], data: Record<string, unknown> = {}, headline = TSHIRT_COPY.headline) => ({ id, attempt_number: 1, is_selected: false, headline, primary_text: TSHIRT_COPY.primaryText, description: TSHIRT_COPY.description, cta: "Shop Now", copywriter_note: null, policy_acknowledgement: null,
  created_at: "2026-12-01T10:00:00.000Z", brief_data: { aiInsights: { creative_hooks: TSHIRT_HOOKS, creative_hooks_status: "generated" }, corrections: { read: { doubts } }, ...data } });
const briefOf = (...rows: Array<ReturnType<typeof row>>) => briefFromRows(campaign as never, rows as never);

let root: Root, host: HTMLElement;
const writeText = vi.fn(), send = vi.fn();
const show = (page: React.ReactNode) => act(async () => root.render(<QueryClientProvider client={new QueryClient()}><ToastProvider>{page}</ToastProvider></QueryClientProvider>));
const buttons = () => [...document.querySelectorAll("button")], button = (label: string) => buttons().find((one) => one.textContent === label)!;
const press = (one: HTMLElement) => act(async () => one.click());
/** Every way out of the page: the copy buttons, the whole brief as text, and the PDF. */
const exits = () => buttons().filter((one) => /copy|pdf/i.test(`${one.getAttribute("aria-label") ?? ""} ${one.textContent}`));
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", send.mockReset());
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: writeText.mockReset() } });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("the full brief", () => {
  it.each([["a line that may not match the photo", row("v-1", [FINDING])], ["a point of Meta's rules nobody looked at", row("v-1", [], { policy: { merchant_checks: [{ text: CHECK }] } })]])("with %s can be read in full, and not copied or downloaded", async (_, version) => {
    await show(<FullBriefPage first={briefOf(version)} />);
    for (const words of [TSHIRT_COPY.headline, "incredibly soft feel", TSHIRT_HOOKS[0].on_screen_text]) expect(host.textContent).toContain(words);
    expect(exits().length).toBeGreaterThanOrEqual(5);
    expect(exits().filter((one) => !one.disabled).map((one) => one.textContent)).toEqual([]);
    await act(async () => exits().forEach((one) => one.click()));
    expect(writeText).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(host.querySelector('a[href^="/campaigns/c-1/studio?version=v-1"]')).not.toBeNull();
  });

  it("is free with another kind of doubt or none, and copies as a whole", async () => {
    for (const doubts of [[], [{ ...FINDING, kind: "customer_opinion" }]]) {
      await show(<FullBriefPage first={briefOf(row("v-1", doubts))} />);
      expect(exits().some((one) => one.disabled)).toBe(false);
    }
    await press(button("Copy everything"));
    for (const words of [WAISTBAND_SENTENCE, TSHIRT_COPY.headline, TSHIRT_HOOKS[2].visual_cue, "WHO SEES IT", "MONEY AND TEST", "SET IT UP IN META"]) expect(writeText.mock.calls[0][0]).toContain(words);
  });

  it("opens at the version its address names, and at the brief's own choice for any other", async () => {
    const brief = briefOf(row("v-1", [], {}, "The first headline"), row("v-2", [], {}, "The second headline"));
    await show(<FullBriefPage first={openAt(brief, "v-1")} />);
    expect(host.textContent).toContain("The first headline");
    expect(host.textContent).not.toContain("The second headline");
    for (const other of [undefined, "v-9", ["v-1", "v-2"]]) expect(openAt(brief, other).chosen).toBe(brief.chosen);
  });
});

describe("a saved brief", () => {
  it("gives no text and can't be finished while a question is open, and leads to where it is answered", async () => {
    await show(<SavedBrief first={briefOf(row("v-1", [FINDING]))} />);
    expect(exits()).toEqual([]);
    expect(button("Finish this brief")).toBeUndefined();
    expect([...host.querySelectorAll("a")].map((one) => one.textContent)).toEqual(expect.arrayContaining(["Answer the question", "View full brief"]));
    await show(<SavedBrief key="free" first={briefOf(row("v-1"))} />);
    await press(button("Copy the ad text"));
    expect(writeText.mock.calls[0][0]).toContain(WAISTBAND_SENTENCE);
  });
});

describe("the merchant's answers", () => {
  const place = { field: "primaryText", text: WAISTBAND_SENTENCE }, key = { line: FINDING.line, quote: FINDING.quote, why: FINDING.why };
  function Desk({ version }: { version: ReturnType<typeof row> }) {
    const desk = useBrief(briefOf(version)), { questions, points } = { questions: desk.version.data.photo_review ? [] : [{ findings: [FINDING], place: version.headline === "unclear" ? null : version.headline === "needed" ? { field: "headline", text: "needed" } : place, choices: version.headline === "unclear" ? [place] : [] }], points: [CHECK] };
    return <>{questions.length > 0 && <PhotoQuestions desk={desk} open={questions as never} picture={null} name="Tee" />}<ConditionList desk={desk} points={points} waiting={questions.length > 0} /><p id="ad">{desk.version.ad.primaryText}</p></>;
  }
  const asked = () => send.mock.calls.map(([path, init]) => [path, JSON.parse(init.body)]);

  it("are sent only by their own button, for the exact line", async () => {
    send.mockImplementation(async () => Response.json({ error: "One.", messages: ["“waterproof”: We could not match this."] }, { status: 422 }));
    await show(<Desk version={row("v-1")} />);
    await press(button("Edit"));
    expect(document.querySelector("textarea")!.value).toBe(WAISTBAND_SENTENCE);
    await press(button("Cancel"));
    expect(send).not.toHaveBeenCalled();
    await press(button("Keep this text"));
    await press(button("Remove this text"));
    await press(button("Edit"));
    await act(async () => { const area = document.querySelector("textarea")!; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, "A hem below the waist."); area.dispatchEvent(new Event("input", { bubbles: true })); });
    await press(button("Use my words"));
    expect(asked()).toEqual([["keep", null], ["remove", null], ["edit", "A hem below the waist."]].map(([decision, text]) => ["/api/campaigns/c-1/photo-review", { versionId: "v-1", finding: key, decision, place, text }]));
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("“waterproof”");
    expect(host.querySelector("#ad")!.textContent).toBe(TSHIRT_COPY.primaryText);   // what was refused changed nothing
  });

  it("can't remove a text the ad needs, and without one clear place ask which sentence it is", async () => {
    await show(<Desk version={row("v-1", [], {}, "needed")} />);
    expect(button("Remove this text").disabled).toBe(true);
    await show(<Desk key="unclear" version={row("v-1", [], {}, "unclear")} />);
    expect(button("Remove this text")).toBeUndefined();
    expect(button("Keep the ad as it is").disabled).toBe(false);
    await press(document.querySelector<HTMLInputElement>('input[type="radio"]')!);
    expect(button("Remove this text").disabled).toBe(false);
  });

  it("change the ad to what the server saved, and only then free Meta's points", async () => {
    const saved = { copy: { headline: "H", primaryText: "Only this.", description: "", copywriterNote: null }, creative_hooks: TSHIRT_HOOKS, photo_review: { decisions: [] } };
    send.mockImplementation(async () => Response.json({ ok: true, saved }));
    await show(<Desk version={row("v-1")} />);
    expect(button("I’ve checked these points").disabled).toBe(true);
    await press(button("Remove this text"));
    expect(host.querySelector("#ad")!.textContent).toBe("Only this.");
    await press(button("I’ve checked these points"));
    expect(asked()[1]).toEqual(["/api/campaigns/c-1/acknowledge", { versionId: "v-1" }]);
    expect(host.textContent).toContain("It’s your own check, not Meta’s approval.");
  });

  it("stay open, and say so, when they could not be saved", async () => {
    send.mockImplementation(async () => new Response("{}", { status: 503 }));
    await show(<Desk version={row("v-1", [], { photo_review: { decisions: [] } })} />);
    await press(button("I’ve checked these points"));
    expect(button("I’ve checked these points")).toBeDefined();
    expect(host.querySelector('[role="alert"]')!.textContent).toBe("Your confirmation could not be saved. Please try again.");
  });
});
