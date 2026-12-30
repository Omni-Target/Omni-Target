import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/toast";
import type { StoreDataResponse } from "@/hooks/useStoreData";
import { AverageFigure } from "./figures";
import type { HomeModel } from "./home-view";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/dashboard", useSearchParams: () => new URLSearchParams() }));
vi.mock("@clerk/nextjs", () => ({ useUser: () => ({ user: null }), useAuth: () => ({ userId: null }), useClerk: () => ({}) }));
import { Updated } from "./home";

let root: Root, host: HTMLElement;
const show = (page: React.ReactNode) => act(async () => root.render(<QueryClientProvider client={new QueryClient()}><ToastProvider>{page}</ToastProvider></QueryClientProvider>));
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("how old the numbers are", () => {
  const data = { connected: true, data: null, refreshing: true, snapshotAt: new Date(Date.now() - 3 * 86_400_000).toISOString() } as unknown as StoreDataResponse;
  const button = () => host.querySelector("button")!;

  it("says the shop is being read while the reading gives signs of life", async () => {
    await show(<Updated data={data} going failed={false} />);
    expect(host.textContent).toContain("Reading your shop again");
    expect(button().disabled).toBe(true);
  });

  it("does not say so when nobody has heard from it, and lets the merchant ask again", async () => {
    await show(<Updated data={data} going quiet failed={false} />);
    expect(host.textContent).toContain("We can’t see if the reading is still going");
    expect(host.textContent).not.toMatch(/Reading your shop again|Refreshing/);
    expect(button().disabled).toBe(false);
  });
});

describe("the average order", () => {
  const average = (orders30: number) => ({ parts: { products: true, stock: true, orders: true, customers: true }, orders: 2, average: { value: 1, orders30, few: orders30 < 10, prices: [20, 34] } }) as unknown as HomeModel;

  it("names the orders it comes from only when it knows how many there were", async () => {
    await show(<AverageFigure model={average(1)} currency="USD" />);
    expect(host.textContent).toContain("This is based on 1 order in the last 30 days");
    await show(<AverageFigure model={average(0)} currency="USD" />);
    expect(host.textContent).toContain("You had no orders in the last 30 days, so this is from the most recent ones we can read.");
    expect(host.textContent).not.toContain("2 orders");
  });
});
