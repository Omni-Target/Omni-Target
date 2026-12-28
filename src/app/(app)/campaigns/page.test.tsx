import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
const store = vi.hoisted(() => ({ storeInsights: { store: { name: "Board Co", currency: "USD" }, products: [] }, storeLoading: false, aiInsights: null, loadingAiInsights: false }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@clerk/nextjs", () => ({ useUser: () => ({ user: { id: "user_test", publicMetadata: {} }, isLoaded: true }) }));
vi.mock("@/components/campaigns/use-store-insights", () => ({
  useStoreInsights: ({ onStoreName }: { onStoreName: (name: string) => void }) => { useEffect(() => onStoreName("Board Co"), [onStoreName]); return store; },
}));
import CampaignsPage from "./page";

const NOTICE = "Based on all the evidence we have so far, advertising this product is likely to lose you money. You can still have the brief: the decision is yours. No credit was charged.";
const DRAFT = { product_name: "Freeride", product_id: "42", product_description: "A board.", express_launch: true };

/** The notice of an expected loss stands between the click and the brief (owner decision 2026-12-28), on the one-click launch too. */
describe("a product that is likely to lose money", () => {
  let root: Root;
  let host: HTMLElement;
  let sent: Array<Record<string, unknown>>;
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  const press = async (name: string) => {
    const button = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(name));
    if (!button) throw new Error(`no button: ${name}`);
    await act(async () => button.click());
    await settle();
  };

  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    sent = [];
    vi.stubGlobal("fetch", vi.fn(async (path: string, init?: { body?: string }) => {
      if (path === "/api/policy/eligibility") return Response.json({ code: "feature_not_enabled" }, { status: 503 });
      if (path !== "/api/campaigns/generate") throw new Error(`unexpected request: ${path}`);
      const body = JSON.parse(init!.body!) as Record<string, unknown>;
      sent.push(body);
      return body.expectedLossAccepted ? Response.json({ code: "model_timeout", error: "The AI did not respond in time.", charged: false }, { status: 503 })
        : Response.json({ code: "expected_loss", message: NOTICE, error: NOTICE, charged: false }, { status: 409 });
    }));
    sessionStorage.setItem("campaign_draft", JSON.stringify(DRAFT));
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<QueryClientProvider client={new QueryClient()}><CampaignsPage /></QueryClientProvider>));
    await settle();
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); sessionStorage.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("the merchant reads the notice first, and the brief is asked for again only when they go on", async () => {
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toHaveProperty("expectedLossAccepted");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(NOTICE);
    expect(document.activeElement?.textContent).toBe("Before we write this brief");
    await press("Write the brief anyway");
    expect(sent).toEqual([sent[0], { ...sent[0], expectedLossAccepted: true }]);   // the same request, with the go-ahead
  });

  it("going back sends nothing, and the next try is asked about again", async () => {
    await press("Back to the brief");
    expect(host.textContent).toContain("Create a campaign brief");
    expect(sent).toHaveLength(1);
    await press("Generate ad copy");
    expect(sent).toHaveLength(2);
    expect(sent[1]).not.toHaveProperty("expectedLossAccepted");
    expect(host.textContent).toContain(NOTICE);
  });
});
