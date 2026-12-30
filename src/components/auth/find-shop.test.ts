import { afterEach, describe, expect, it, vi } from "vitest";
import { findShop } from "./find-shop";

const answers = (body: unknown, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => Response.json(body, { status })));
afterEach(() => vi.unstubAllGlobals());

describe("finding the shop behind an address", () => {
  it("gives Shopify's own name for it", async () => {
    answers({ isShopify: true, myshopifyDomain: "tansy.myshopify.com" });
    expect(await findShop("tansyandvale.com")).toEqual({ shop: "tansy.myshopify.com" });
  });
  it("knows an address without a shop from one we could not check", async () => {
    answers({ isShopify: false, myshopifyDomain: null, error: "Not a Shopify store" });
    expect(await findShop("example.com")).toMatchObject({ notFound: true });
    answers({}, 500);
    expect(await findShop("example.com")).toEqual({ error: "We couldn’t check this address right now. Please try again in a minute." });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await findShop("example.com")).not.toHaveProperty("notFound");
  });
});
