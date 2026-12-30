import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const address = vi.hoisted(() => ({ query: "" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(address.query), useRouter: () => ({}), usePathname: () => "/pricing" }));
vi.mock("@/components/tour/tour", () => ({ usePageTour: () => {} }));
import { NO_CREDITS } from "@/lib/billing-return";
import { Credits } from "./credits";

let root: Root, host: HTMLElement;
const send = vi.fn(), balance = (credits: number, more = {}) => ({ credits_balance: credits, is_unlimited: false, unlimited_until: null, shop: "a.myshopify.com", ...more });
const show = async (query: string, answer: object | number) => {
  address.query = query;
  send.mockImplementation(async (url: string) => (url === "/api/user/credits" ? (typeof answer === "number" ? new Response("{}", { status: answer }) : Response.json(answer)) : new Response("{}", { status: 502 })));
  await act(async () => root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Credits /></QueryClientProvider>));
  await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
};
const buttons = (words: RegExp) => [...document.querySelectorAll("button")].filter((one) => words.test(one.textContent!));
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })); vi.stubGlobal("fetch", send.mockReset()); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("the balance", () => {
  it("is never shown as zero when it can’t be read, and nothing can be bought", async () => {
    await show("", 500);
    expect(host.textContent).toContain("We can’t read it right now");
    expect(host.textContent).not.toMatch(/No credits left|\b0 credits/);
    expect(buttons(/^Buy/).map((one) => one.disabled)).toEqual([true, true, true]);
  });
  it("is told as it is: some, one, none, unlimited, and without a shop", async () => {
    for (const [answer, words] of [[balance(7), "That’s enough for 7 briefs"], [balance(1), "1 creditThat’s enough for one brief"], [balance(0), "No credits left"], [balance(3, { is_unlimited: true, unlimited_until: "2027-02-01T12:00:00Z" }), "until 1 February 2027"], [balance(2, { shop: null }), "Connect your shop first"]] as const) {
      await act(async () => root.unmount()); root = createRoot(host);
      await show("", answer);
      expect(host.textContent).toContain(words);
    }
    expect(buttons(/^Buy/).every((one) => one.disabled)).toBe(true);
  });
});

describe("buying", () => {
  it("asks first, and says that nothing was charged when Shopify’s page doesn’t open", async () => {
    await show("", balance(7));
    await act(async () => buttons(/^Buy 10/)[0].click());
    expect(document.querySelector("[role=dialog]")!.textContent).toContain("Buy 10 credits for $25?");
    expect(send.mock.calls.filter(([url]) => url !== "/api/user/credits")).toEqual([]);
    await act(async () => buttons(/Pay with Shopify/)[0].click());
    expect(JSON.parse(send.mock.calls.find(([url]) => url === "/api/shopify/billing/create")![1].body)).toEqual({ shop: "a.myshopify.com", plan: "growth" });
    expect(document.querySelector("[role=dialog] [role=alert]")!.textContent).toContain("You weren’t charged.");
  });
});

describe("coming back from Shopify", () => {
  it("says what was added and what there is now", async () => {
    await show("billing=success&credits=10", balance(17));
    expect(host.textContent).toContain("We’ve added 10 credits, so you now have 17.");
  });
  it("has words for every reason, shows none of the address, and says “weren’t charged” only when that is known", async () => {
    for (const reason of [...NO_CREDITS, "<b>free text</b>"]) {
      await act(async () => root.unmount()); root = createRoot(host);
      await show(`billing=error&reason=${encodeURIComponent(reason)}`, balance(7));
      expect(host.textContent).not.toContain("free text");
      expect(host.textContent).not.toContain("We’ve added");
      expect(host.textContent!.includes("weren’t charged"), reason).toBe(["not_paid", "test"].includes(reason));
    }
  });
});
