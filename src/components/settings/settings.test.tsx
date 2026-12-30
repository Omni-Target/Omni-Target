import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/settings/costs" }));
vi.mock("@/components/tour/tour", () => ({ usePageTour: () => {} }));
vi.mock("@/hooks/useShop", () => ({ useShop: () => ({ state: "home", snapshot: null }) }));
import { ToastProvider } from "@/components/ui/toast";
import { dropAllDrafts } from "@/lib/drafts";
import { DEFAULT_BRAND_VOICE } from "@/modules/creative/brand-voice";
import { CostsPart } from "./costs";
import { CustomerDataPart, type CustomerDataRequest } from "./customer-data";
import { LimitsPart, monthWords } from "./limits";
import { VoicePart } from "./voice";

let root: Root, host: HTMLElement;
const send = vi.fn();
const mount = () => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); }, leave = async () => { await act(async () => root.unmount()); host.remove(); };
const show = (page: React.ReactNode) => act(async () => root.render(<QueryClientProvider client={new QueryClient()}><ToastProvider>{page}</ToastProvider></QueryClientProvider>));
const field = <T extends HTMLElement = HTMLInputElement>(label: string) => { const found = [...host.querySelectorAll("label")].find((one) => one.textContent!.startsWith(label) && one.htmlFor)!; return document.getElementById(found.htmlFor) as unknown as T; };
const type = (one: HTMLInputElement | HTMLTextAreaElement, text: string) => act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(one), "value")!.set!.call(one, text); one.dispatchEvent(new Event("input", { bubbles: true })); });
const button = (label: string) => [...host.querySelectorAll("button")].find((one) => one.textContent === label)!;
const submit = () => act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
const none = { currency: "USD", inputs: [] };
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })); vi.stubGlobal("fetch", send.mockReset()); dropAllDrafts(); mount(); });
afterEach(async () => { await leave(); vi.unstubAllGlobals(); });

describe("costs", () => {
  it("keeps what was typed when saving fails, then saves it", async () => {
    await show(<CostsPart initial={none} />);
    await type(field("Payment processing rate"), "2,9");
    expect(host.textContent).toContain("You have changes that aren’t saved yet.");
    send.mockResolvedValueOnce(new Response("{}", { status: 503 }));
    await submit();
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("We couldn’t save your costsWhat you typed is still here.");
    expect(field("Payment processing rate").value).toBe("2,9");
    send.mockResolvedValueOnce(Response.json({}));
    await submit();
    const [change] = JSON.parse(send.mock.calls[1][1].body).changes;
    expect(change).toMatchObject({ key: "payment_rate", state: "merchant_entered" });
    expect(change.value).toBeCloseTo(0.029, 10);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).not.toContain("aren’t saved yet");
    expect(field("Payment processing rate").value).toBe("2.9");
  });

  it("doesn’t send a number that can’t be right", async () => {
    await show(<CostsPart initial={none} />);
    await type(field("Payment processing rate"), "29");
    expect(field("Payment processing rate").getAttribute("aria-invalid")).toBe("true");
    expect(button("Save costs").disabled).toBe(true);
    await submit();
    expect(send).not.toHaveBeenCalled();
  });

  it("keeps a draft while another part is open, and not for the next person", async () => {
    await show(<CostsPart initial={none} />);
    await type(field("Shipping cost per order"), "4.60");
    await leave(); mount();
    await show(<CostsPart initial={none} />);
    expect(field("Shipping cost per order").value).toBe("4.60");
    await leave(); dropAllDrafts(); mount();
    await show(<CostsPart initial={none} />);
    expect(field("Shipping cost per order").value).toBe("");
  });
});

describe("advertising limits", () => {
  it("shows that Meta’s way of counting is not known until the merchant says", async () => {
    await show(<LimitsPart initial={none} />);
    expect(host.querySelector<HTMLInputElement>("input[type=radio]:checked")!.value).toBe("");
    await act(async () => host.querySelector<HTMLInputElement>('input[value="0"]')!.click());
    send.mockResolvedValueOnce(Response.json({}));
    await submit();
    expect(JSON.parse(send.mock.calls[0][1].body).changes).toEqual([{ key: "purchase_event_basis", value: 0, state: "merchant_entered" }]);
  });

  it.each([[600, 140, "Your $600 a month covers four tests of $140."], [100, 140, "One test of $140 would be more than your month allows, so we’d stay under $100."], [600, null, "We’ll never suggest more than $600 in a month."], [null, 140, "We’ll never suggest more than $140 for one test."]])("says what %s a month and %s a test mean", (month, test, words) => expect(monthWords(month, test, (n) => `$${n}`)).toBe(words));
});

describe("brand voice", () => {
  it("starts with the tone left open, and keeps the words when saving fails", async () => {
    await show(<VoicePart initial={DEFAULT_BRAND_VOICE} />);
    expect(field<HTMLSelectElement>("Default tone").value).toBe("");
    expect(host.querySelector<HTMLInputElement>("input[type=checkbox]")!.checked).toBe(false);
    await type(field<HTMLTextAreaElement>("Words to avoid"), "cheap\ngame changer");
    send.mockRejectedValueOnce(new Error("offline"));
    await submit();
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("Check your connection and try again.");
    expect(field<HTMLTextAreaElement>("Words to avoid").value).toBe("cheap\ngame changer");
    send.mockResolvedValueOnce(Response.json({}));
    await submit();
    expect(JSON.parse(send.mock.calls[1][1].body)).toEqual({ emDashesAllowed: false, avoidedWords: ["cheap", "game changer"], defaultTone: null });
  });
});

describe("customer data requests", () => {
  const request = (part: Partial<CustomerDataRequest>): CustomerDataRequest => ({ request_id: "r-1", status: "ready", customer_shopify_id: 501, order_count: 2, received_at: "2026-11-01T10:00:00Z", due_at: "2026-12-01T10:00:00Z", exported_at: "2026-11-01T10:05:00Z", expires_at: "2026-12-01T10:05:00Z", download_count: 0, ...part });
  it("offers a file only when it is ready", async () => {
    await show(<CustomerDataPart requests={[request({}), request({ request_id: "a", status: "pending" }), request({ request_id: "b", status: "expired" }), request({ request_id: "c", status: "withdrawn", customer_shopify_id: null })]} />);
    expect([...host.querySelectorAll("a")].map((one) => one.getAttribute("href"))).toEqual(["/api/compliance/exports/r-1"]);
    for (const words of ["Customer 501", "You can download it until 1 December.", "Shopify asks for it by 1 December.", "We deleted the file after 30 days.", "this customer’s data has since been erased"]) expect(host.textContent).toContain(words);
  });
  it("says so when there are none", async () => { await show(<CustomerDataPart requests={[]} />); expect(host.textContent).toContain("No requests"); });
});
