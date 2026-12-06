import { describe, expect, it } from "vitest";
import { mapDiscountNode, normalizeShopifyQlRows } from "./shopify-intelligence";

describe("normalizeShopifyQlRows", () => {
  it("normalizes ShopifyQL array rows using returned column names", () => {
    expect(
      normalizeShopifyQlRows({
        columns: [{ name: "sessions" }, { name: "conversion_rate" }],
        rows: [["100", "2.5%"]],
      }),
    ).toEqual([{ sessions: "100", conversion_rate: "2.5%" }]);
  });

  it("preserves object rows and ignores unusable rows", () => {
    expect(
      normalizeShopifyQlRows({ rows: [{ sessions: 12 }, "bad", null] }),
    ).toEqual([{ sessions: 12 }]);
  });
});

describe("mapDiscountNode (Phase 6, task 4: discount applicability as Shopify states it)", () => {
  const products = (ids: number[], more = false) => ({ nodes: ids.map((id) => ({ id: `gid://shopify/Product/${id}` })), pageInfo: { hasNextPage: more } });
  const variants = (ids: number[], more = false) => ({ nodes: ids.map((id) => ({ id: `gid://shopify/ProductVariant/${id}` })), pageInfo: { hasNextPage: more } });
  const basic = (items: unknown, extra: Record<string, unknown> = {}) => mapDiscountNode({
    id: "gid://shopify/DiscountCodeNode/1",
    discount: {
      __typename: "DiscountCodeBasic", title: "All products 20% off", summary: "20% off", status: "ACTIVE",
      startsAt: "2026-09-01T00:00:00Z", endsAt: null, context: { __typename: "DiscountBuyerSelectionAll" }, minimumRequirement: null,
      customerGets: { value: { __typename: "DiscountPercentage", percentage: 0.2 }, items: items as never },
      ...extra,
    },
  });

  it("records the type, window, value, buyers and minimum", () => {
    expect(basic({ __typename: "AllDiscountItems", allItems: true })).toEqual({
      id: "gid://shopify/DiscountCodeNode/1", title: "All products 20% off", summary: "20% off", status: "ACTIVE",
      type: "DiscountCodeBasic", starts_at: "2026-09-01T00:00:00Z", ends_at: null,
      value: { kind: "percentage", percentage: 0.2 }, items: { kind: "all" }, buyers: "all", minimum: "none",
    });
    expect(basic(null, {
      customerGets: { value: { __typename: "DiscountAmount", amount: { amount: "5.00", currencyCode: "NGN" }, appliesOnEachItem: false }, items: null },
      minimumRequirement: { __typename: "DiscountMinimumSubtotal" }, context: { __typename: "DiscountCustomerSegments" },
    })).toMatchObject({ value: { kind: "amount", amount: "5.00", currency: "NGN", applies_on_each_item: false }, minimum: "subtotal", buyers: "segments" });
  });

  it("lists products and variants by ID, complete only when Shopify says there are no more", () => {
    expect(basic({ __typename: "DiscountProducts", products: products([30, 10, 10]), productVariants: variants([7]) }).items)
      .toEqual({ kind: "products", product_ids: [10, 30], variant_ids: [7], complete: true });
    expect(basic({ __typename: "DiscountProducts", products: products([10], true), productVariants: variants([]) }).items)
      .toMatchObject({ kind: "products", complete: false });
    expect(basic({ __typename: "DiscountProducts", products: products([10]) }).items).toMatchObject({ complete: false });
  });

  it("never infers what a discount applies to from its title: anything not read is unknown, with the reason", () => {
    expect(basic({ __typename: "AllDiscountItems", allItems: false }).items).toEqual({ kind: "unknown", reason: "all_items_not_confirmed" });
    expect(basic(undefined).items).toEqual({ kind: "unknown", reason: "items_not_read" });
    expect(basic({ __typename: "DiscountCollections" }).items).toEqual({ kind: "collections" });
    const app = mapDiscountNode({ id: "gid://shopify/DiscountAutomaticNode/2", discount: { __typename: "DiscountAutomaticApp", title: "All products free", status: "ACTIVE" } });
    expect(app).toMatchObject({ items: { kind: "unknown", reason: "app_discount" }, buyers: "unknown", minimum: "unknown", value: { kind: "unknown" } });
    const bxgy = mapDiscountNode({ id: "gid://shopify/DiscountCodeNode/3", discount: { __typename: "DiscountCodeBxgy", title: "Buy 2 get 1", status: "ACTIVE" } });
    expect(bxgy.items).toEqual({ kind: "unknown", reason: "buy_x_get_y" });
    const shipping = mapDiscountNode({ id: "gid://shopify/DiscountCodeNode/4", discount: { __typename: "DiscountCodeFreeShipping", title: "Free shipping on everything", status: "ACTIVE" } });
    expect(shipping.items).toEqual({ kind: "none" });
  });
});
