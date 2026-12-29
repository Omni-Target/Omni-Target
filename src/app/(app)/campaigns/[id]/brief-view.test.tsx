import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TSHIRT_COPY, TSHIRT_HOOKS, WAISTBAND_SENTENCE } from "@/modules/creative/__fixtures__/tshirt";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));

import { BriefView } from "./brief-view";

/** The saved brief's page while a line may contradict the photo, and after the merchant's answer (owner decision D24). */
const FINDING = { line: "primaryText", quote: "Your tee meets your waistband", kind: "contradicts_photo", certain: "no", why: "The photo shows bare skin." };
const KEPT = { finding: FINDING, decision: "keep", field: "primaryText", original: WAISTBAND_SENTENCE, text: null, placed_by: "reader", by: "u", at: "t" };
const version = (doubts: unknown[], data: Record<string, unknown> = {}) => ({
  id: "v-1", attempt_number: 1, is_selected: true, headline: TSHIRT_COPY.headline, primary_text: TSHIRT_COPY.primaryText, description: TSHIRT_COPY.description, cta: "Shop Now", copywriter_note: null,
  brief_data: { aiInsights: { creative_hooks: TSHIRT_HOOKS, creative_hooks_status: "generated" }, corrections: { read: { doubts } }, ...data },
});
const campaign = { id: "c-1", status: "draft", media_url: "https://cdn.example.com/tee.jpg", brand_name: "Shop", product_name: "Tee", campaign_goal: "Sales" };

let root: Root;
let host: HTMLElement;
const writeText = vi.fn();
const send = vi.fn();
const show = (one: ReturnType<typeof version>) => act(async () => root.render(
  <QueryClientProvider client={new QueryClient()}><BriefView campaign={campaign as never} versions={[one] as never} /></QueryClientProvider>));
const buttons = () => [...host.querySelectorAll("button")];
/** Every way out of the page: the copy buttons, the whole brief as text, and the PDF. */
const exits = () => buttons().filter((one) => /copy|pdf/i.test(`${one.getAttribute("aria-label") ?? ""} ${one.textContent}`));
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", send.mockReset());
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: writeText.mockReset() } });
  refresh.mockReset();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("a brief with an open question about its photo", () => {
  it("can be read in full, and not copied or downloaded in any way", async () => {
    await show(version([FINDING]));
    expect(host.textContent).toContain("Check this against your photo");
    for (const words of [TSHIRT_COPY.headline, "incredibly soft feel", TSHIRT_HOOKS[0].on_screen_text]) expect(host.textContent).toContain(words);
    expect(exits().length).toBeGreaterThanOrEqual(8); // headline, primary text, description, three hooks, PDF, copied text
    expect(exits().filter((one) => !one.disabled).map((one) => one.textContent)).toEqual([]);
    await act(async () => exits().forEach((one) => one.click()));
    expect(writeText).not.toHaveBeenCalled();
  });

  it("is read again after the answer, and then copies as before", async () => {
    send.mockResolvedValue(Response.json({ ok: true, saved: {} }));
    await show(version([FINDING]));
    await act(async () => buttons().find((one) => one.textContent === "Keep this text")!.click());
    expect(send.mock.calls[0][0]).toBe("/api/campaigns/c-1/photo-review");
    expect(refresh).toHaveBeenCalledTimes(1);
    await show(version([FINDING], { photo_review: { decisions: [KEPT] } }));
    expect(exits().some((one) => one.disabled)).toBe(false);
    await act(async () => exits().filter((one) => !/pdf/i.test(one.textContent ?? "")).forEach((one) => one.click()));
    expect(writeText.mock.calls.some(([text]) => text === TSHIRT_COPY.primaryText)).toBe(true);
    expect(writeText.mock.calls.some(([text]) => text.includes(WAISTBAND_SENTENCE) && text.includes(TSHIRT_COPY.headline))).toBe(true);
  });

  it("is unlike one with another kind of doubt or none, which copy at once", async () => {
    for (const doubts of [[], [{ ...FINDING, kind: "customer_opinion" }]]) {
      await show(version(doubts));
      expect(host.textContent).not.toContain("against your photo");
      expect(exits().some((one) => one.disabled)).toBe(false);
    }
  });
});
