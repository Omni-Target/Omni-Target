// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

/** What a visit to a product's page settles (readiness version 4). The network is replaced by what real stores answered. */
const safeFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/net/safe-fetch", () => ({ safeFetch }));
import { visitProductPage } from "./storefront";

const SHOP = "https://kasa.myshopify.com";
const PRODUCT = { online_store_url: null, handle: "ego-pants", shopDomain: "kasa.myshopify.com" };
const reaches = (path: string, status = 200) => safeFetch.mockResolvedValue({ status, url: new URL(path, SHOP).toString(), headers: {}, body: Buffer.from(""), truncated: false });
beforeEach(() => { safeFetch.mockReset(); });

describe("a visit to the product's page", () => {
  it.each(["/password", "/en-gb/password", "https://kasa.example/password"])("finds the store locked when shoppers are sent to %s", async (path) => {
    reaches(path);
    expect(await visitProductPage(PRODUCT)).toBe("password");
  });

  it.each(["/products/ego-pants", "/fr/products/ego-pants", "https://kasa.example/collections/all/products/ego-pants"])("finds it open at %s", async (path) => {
    reaches(path);
    expect(await visitProductPage(PRODUCT)).toBe("open");
  });

  it("settles nothing when another page opens, the page is not there, the store refuses the visit or does not answer", async () => {
    for (const [path, status] of [["/collections/mens", 200], ["/", 200], ["/products/ego-pants", 404], ["/products/ego-pants", 403], ["/products/ego-pants", 429], ["/products/ego-pants", 503]] as const) {
      reaches(path, status);
      expect(await visitProductPage(PRODUCT), `${path} ${status}`).toBe("unknown");
    }
    safeFetch.mockRejectedValue(new Error("timeout"));
    expect(await visitProductPage(PRODUCT)).toBe("unknown");
  });

  it("asks once, for the headers only, at the address Shopify gives, or else at the product's own on the shop's domain", async () => {
    reaches("/products/ego-pants");
    await visitProductPage({ ...PRODUCT, online_store_url: "https://kasa.example/products/ego-pants" });
    await visitProductPage({ ...PRODUCT, handle: "a b/c" });
    expect(safeFetch.mock.calls.map(([url]) => url)).toEqual(["https://kasa.example/products/ego-pants", `${SHOP}/products/a%20b%2Fc`]);
    expect(safeFetch.mock.calls[0][1]).toMatchObject({ method: "HEAD", timeoutMs: 5_000 });
    expect(JSON.stringify(safeFetch.mock.calls)).not.toMatch(/token|authorization|cookie/i);
    safeFetch.mockClear();
    expect(await visitProductPage({ ...PRODUCT, handle: null })).toBe("unknown");
    expect(safeFetch).not.toHaveBeenCalled();
  });
});
