import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("./evidence-package/repository", () => ({ loadEvidenceSource: m.load }));
import { wordsLeftOut } from "./left-out";

const T = "2026-12-20T00:00:00.000Z", ask = { workspaceId: "8fe41d08-0000-4000-8000-000000000001", userId: "u1", productId: 1001, now: new Date("2026-12-21T10:00:00.000Z") };
const source = (description: string, title = "Plain cotton tee") => ({
  workspace_id: ask.workspaceId, shop: { shop_key: 7, shopify_shop_id: "555", myshopify_domain: "synthetic.myshopify.com" },
  product: { shopify_id: 1001, title, handle: null, status: "ACTIVE", product_type: null, vendor: "Example", category: null, category_id: "aa-1-13-8", tags: [], description_excerpt: description, description_truncated: false, is_gift_card: false, published_at: null, shopify_created_at: null, shopify_updated_at: T, synced_at: T, fields_version: 1, online_store_url: null },
  variants: [{ shopify_id: 11, title: "Default Title", position: 1, selected_options: [], price: "20.00", compare_at_price: null, available_for_sale: true, country_of_origin: null, province_of_origin: null, shopify_updated_at: T, synced_at: T }],
  metafields: [], metaobjects: [], settings: null, context: null, sibling_titles: [],
});
beforeEach(() => { m.load.mockReset(); });

it("names the words in the shop's own description that an ad can't repeat, each once, with the reason in plain words", async () => {
  m.load.mockResolvedValue(source("A soft cotton tee. Eco-friendly, and eco-friendly again. Free shipping on every order."));
  const left = await wordsLeftOut({ ...ask, words: null });
  expect(left!.map((one) => one.claim.toLowerCase())).toEqual(expect.arrayContaining(["eco-friendly", expect.stringContaining("free shipping")]));
  expect(left!.filter((one) => one.claim.toLowerCase() === "eco-friendly")).toHaveLength(1);
  for (const one of left!) expect(one.why).toMatch(/^[A-Z].+\.$/);
});

it("finds nothing in an ordinary description, and looks at the merchant's own words when there are any", async () => {
  m.load.mockResolvedValue(source("A soft cotton tee with a round neck."));
  expect(await wordsLeftOut({ ...ask, words: null })).toEqual([]);
  expect((await wordsLeftOut({ ...ask, words: "Clinically proven to cure eczema." }))!.length).toBeGreaterThan(0);
});

it("knows no product of another workspace", async () => {
  m.load.mockResolvedValue(null);
  expect(await wordsLeftOut({ ...ask, words: null })).toBeNull();
  expect(m.load).toHaveBeenCalledWith(ask.workspaceId, "u1", 1001);
});
