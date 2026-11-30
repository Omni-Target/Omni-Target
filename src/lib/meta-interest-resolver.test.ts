import { describe, expect, it } from "vitest";
import {
  buildMetaInterestSearchSeeds,
  resolveVerifiedMetaInterests,
  type MetaAdInterestRaw,
} from "./meta-interest-resolver";

describe("meta-interest-resolver", () => {
  it("seeds from the product's type and title nouns and the AI's phrases: no Online shopping default and no fashion-only rules (Phase 5, task 7)", () => {
    const seeds = buildMetaInterestSearchSeeds({
      candidateInterests: [
        "Online Shopping",
        "Women's Fashion",
        "Contemporary Fashion Design",
        "Going Out Outfits",
        "Boutique Shopping",
      ],
      productTitle: "Jindu Bubble Short | Wild Berry",
      productType: "Shorts",
      gender: "Women",
      productPrice: 85000,
      storeAov: 95000,
    });

    expect(seeds).toEqual(["Shorts", "Bubble Short", "Women's Fashion", "Contemporary Fashion Design", "Going Out Outfits", "Boutique Shopping"]);
    for (const removed of ["Online shopping", "Online Shopping", "Women's clothing", "Designer clothing", "Luxury goods", "Boutiques", "Fashion design", "Nightlife"]) {
      expect(seeds).not.toContain(removed);
    }
  });

  it("is not fashion-specific: a snowboard is searched as a snowboard", () => {
    expect(buildMetaInterestSearchSeeds({ candidateInterests: [], productTitle: "Freeride Mountain Snowboard #027781", productType: "Snowboards" }))
      .toEqual(["Snowboards", "Mountain Snowboard"]);
  });

  it("verifies interests against Meta adinterest response, rejecting bands, wrong gender, and downmarket tags", async () => {
    const mockCatalog: Record<string, MetaAdInterestRaw[]> = {
      "online shopping": [
        {
          id: "1",
          name: "Online shopping (retail)",
          topic: "Shopping and fashion",
          audience_size_lower_bound: 800_000_000,
        },
      ],
      skirt: [
        {
          id: "2",
          name: "Modern Skirts",
          topic: "News and entertainment",
          disambiguation_category: "Musician/band",
          audience_size_lower_bound: 900_000,
        },
        {
          id: "3",
          name: "Skirt (clothing)",
          topic: "Shopping and fashion",
          audience_size_lower_bound: 120_000_000,
        },
      ],
      "women's fashion": [
        {
          id: "4",
          name: "men's fashion (clothing)",
          topic: "Shopping and fashion",
          audience_size_lower_bound: 90_000_000,
        },
        {
          id: "5",
          name: "Women's fashion (clothing)",
          topic: "Shopping and fashion",
          audience_size_lower_bound: 450_000_000,
        },
      ],
      "boutique shopping": [
        {
          id: "7",
          name: "Boutique shopping (retail)",
          topic: "Shopping and fashion",
          audience_size_lower_bound: 95_000_000,
        },
      ],
      "fast fashion": [
        {
          id: "8",
          name: "Fast fashion (clothing)",
          topic: "Shopping and fashion",
          audience_size_lower_bound: 50_000_000,
        },
      ],
    };

    const queries: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      const q = (url.searchParams.get("q") || "").toLowerCase();
      queries.push(q);
      return new Response(
        JSON.stringify({ data: mockCatalog[q] || [] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const resolved = await resolveVerifiedMetaInterests({
      candidateInterests: [
        "Online Shopping",
        "Women's Fashion",
        "Fast fashion",
        "Boutique Shopping",
      ],
      productTitle: "Ciao Bella Skirt | Mocha",
      productType: "Skirt",
      gender: "Women",
      productPrice: 95000,
      storeAov: 95000,
      accessToken: "mock-token",
      fetchImpl: mockFetch,
    });

    expect(resolved).toEqual([
      "Skirt",
      "Women's fashion",
      "Boutique shopping",
    ]);
    expect(resolved).not.toContain("Modern Skirts");
    expect(resolved).not.toContain("Men's fashion");
    expect(resolved).not.toContain("Fast fashion");
    expect(queries).not.toContain("online shopping");
  });
});
