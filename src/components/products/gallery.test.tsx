// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Gallery, inSight, placeOf } from "./gallery";
import type { Row } from "./product-view";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/products", useSearchParams: () => new URLSearchParams() }));
vi.mock("@clerk/nextjs", () => ({ useUser: () => ({ user: null }), useAuth: () => ({ userId: null }), useClerk: () => ({}) }));
import { factOf } from "./products";

let root: Root, host: HTMLElement;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); HTMLElement.prototype.setPointerCapture = vi.fn(); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const ITEMS = ["Bag", "Candle", "Runner", "Serum", "Vase"].map((name, i) => ({ id: String(i + 1), name, picture: `https://cdn/${i}.jpg` }));
const onOpen = vi.fn(), onLight = vi.fn();
const show = async (over: { items?: typeof ITEMS; first?: string } = {}) => {
  await act(async () => root.render(<Gallery items={ITEMS} label="Your products" onOpen={onOpen} onLight={onLight} openWords="Look at this product" {...over}>{(item) => <h3>{item.name}</h3>}</Gallery>));
};
beforeEach(() => { onOpen.mockClear(); onLight.mockClear(); });
const named = (name: string) => host.querySelector<HTMLElement>(`button[aria-label="${name}"]`);
const press = (name: string) => act(async () => named(name)!.click());
const aside = (name: string) => `Bring into the light: ${name}`, inLight = (name: string) => `Look at this product: ${name}`;
const lit = () => host.querySelector("[aria-current=true]")?.getAttribute("aria-label");
const row = () => host.querySelector("[role=group]")!;

describe("where the products stand", () => {
  it("puts the others on both sides of the one in the light, as a circle", () => {
    expect([0, 1, 2, 3, 4].map((i) => placeOf(i, 0, 5))).toEqual([0, 1, 2, -2, -1]);
    expect([0, 1, 2, 3, 4].map((i) => placeOf(i, 4, 5))).toEqual([1, 2, -2, -1, 0]);
    expect([0, 1].map((i) => placeOf(i, 0, 2))).toEqual([0, 1]);
    expect(placeOf(0, 0, 1)).toBe(0);
  });

  it("shows two on each side at most, and as many on the left as on the right", () => {
    for (const count of [3, 4, 5, 6, 7, 12]) for (let at = 0; at < count; at++) {
      const seen = Array.from({ length: count }, (_, i) => placeOf(i, at, count)).filter((place) => inSight(place, count));
      expect(seen.length).toBeLessThanOrEqual(5);
      expect(seen.reduce((sum, place) => sum + place, 0)).toBe(0);
    }
    expect(inSight(1, 2)).toBe(true); // of two, the other one is seen
  });
});

describe("the gallery", () => {
  it("brings a product into the light when it is pressed, and opens it only when it is pressed there", async () => {
    await show();
    expect(lit()).toBe(inLight("Bag"));
    await press(aside("Runner"));
    expect(lit()).toBe(inLight("Runner"));
    expect(onLight).toHaveBeenCalledWith(ITEMS[2]);
    expect(onOpen).not.toHaveBeenCalled();
    await press(inLight("Runner"));
    expect(onOpen).toHaveBeenCalledWith(ITEMS[2]);
  });

  it("says the words of the product in the light and of no other", async () => {
    await show();
    const heard = () => Array.from(host.querySelectorAll("h3")).filter((one) => !one.closest("[aria-hidden=true]")).map((one) => one.textContent);
    expect(heard()).toEqual(["Bag"]);
    await press(aside("Candle"));
    expect(heard()).toEqual(["Candle"]);
    expect(host.querySelectorAll("[inert]")).toHaveLength(4);
  });

  it("hides a product that does not fit beside the others, so the keyboard cannot reach it either", async () => {
    await show({ items: [...ITEMS, { id: "6", name: "Towel", picture: "" }, { id: "7", name: "Chair", picture: "" }] });
    expect(named(aside("Serum"))!.closest("li")!.classList.contains("invisible")).toBe(true);
    expect(named(aside("Candle"))!.closest("li")!.classList.contains("invisible")).toBe(false);
  });

  it("goes round with the arrow keys and the two buttons, and says where it is only after a move", async () => {
    await show();
    const status = host.querySelector("[role=status]")!;
    expect(status.textContent).toBe("");
    await act(async () => { row().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
    expect(lit()).toBe(inLight("Vase"));
    expect(document.activeElement).toBe(named(inLight("Vase")));
    expect(status.textContent).toBe("Vase, 5 of 5");
    await press("Next product");
    expect(lit()).toBe(inLight("Bag"));
  });

  it("follows the finger, and does not take the end of a swipe for a press", async () => {
    vi.useFakeTimers();
    await show();
    const swipe = (to: number) => act(async () => { for (const [type, clientX] of [["pointerdown", 300], ["pointermove", to], ["pointerup", to]] as const) row().dispatchEvent(new MouseEvent(type, { clientX, bubbles: true })); });
    await swipe(200);
    expect(lit()).toBe(inLight("Candle"));
    await press(inLight("Candle"));
    expect(onOpen).not.toHaveBeenCalled();
    await act(async () => { vi.runAllTimers(); });
    await swipe(320); // hardly moved
    expect(lit()).toBe(inLight("Candle"));
    await act(async () => { vi.runAllTimers(); });
    await press(inLight("Candle"));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("starts with the product it is given, and follows when another one is given", async () => {
    await show({ first: "4" });
    expect(lit()).toBe(inLight("Serum"));
    await press(aside("Vase"));
    await show({ first: "4" });
    expect(lit()).toBe(inLight("Vase")); // the merchant's own choice stays
    await show({ first: "2" });
    expect(lit()).toBe(inLight("Candle"));
    await show({ first: "2", items: ITEMS.filter((one) => one.id !== "2") });
    expect(lit()).toBe(inLight("Bag"));
  });

  it("has nothing to turn when there is one product, and shows nothing when there is none", async () => {
    await show({ items: ITEMS.slice(0, 1) });
    expect(named("Next product")).toBeNull();
    await show({ items: [] });
    expect(host.innerHTML).toBe("");
  });

  it("says that a picture is missing, also when it does not come", async () => {
    await show({ items: ITEMS.slice(0, 1) });
    expect(host.textContent).not.toContain("No picture yet");
    await act(async () => { host.querySelector("img")!.dispatchEvent(new Event("error")); });
    expect(host.textContent).toContain("No picture yet");
  });
});

describe("the one fact under a picture on the wall", () => {
  const row = (over: Partial<Row>, stock: boolean | null = true) => ({ product: { id: "1", name: "Bag", price: 20, image_url: "", in_stock: stock }, first: 12, role: null, left: 8.5, lacks: { sold: null, missing: [] }, ...over }) as Row;
  it("follows what the list is sorted by, and says first that a product is sold out", () => {
    expect(factOf(row({}), "best", "USD")?.text).toBe("12 first orders");
    expect(factOf(row({ first: 1 }), "best", "USD")?.text).toBe("1 first order");
    expect(factOf(row({ first: 0 }), "best", "USD")).toBeNull();
    expect(factOf(row({ first: null }), "best", "USD")).toBeNull();
    expect(factOf(row({}), "left", "USD")?.text).toContain("after product cost");
    expect(factOf(row({ left: null }), "left", "USD")?.text).toBe("No cost yet");
    expect(factOf(row({}), "name", "USD")).toBeNull();
    expect(factOf(row({}, false), "left", "USD")).toEqual({ text: "Sold out", stop: true });
    expect(factOf(row({}, null), "name", "USD")).toBeNull();
  });
});
