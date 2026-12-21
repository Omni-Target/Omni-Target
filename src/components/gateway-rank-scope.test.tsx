import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { CommandCenterHero } from "./dashboard/command-center-hero";
import { ProductIntelCard } from "./dashboard/product-intel-card";
import { ProductCard } from "./products/product-card";

// OT-ONEOFF-01 PR A, R-OT3: the scope of a top Gateway candidate is visible text on every device, not a hover title,
// and the badge that claims the rank points at it.

const SCOPE =
  "Ranked first of 4 eligible in-stock Gateway candidates in your latest store snapshot of 1,000 products (2,400 active products in your catalogue; the rest were not ranked).";

const render = (element: ReactElement) => new DOMParser().parseFromString(renderToStaticMarkup(element), "text/html");

/** The element the claim describes itself by, if any: its text must be the scope sentence. */
function describedScope(doc: Document, claim: string) {
  const badge = [...doc.querySelectorAll("[aria-describedby]")].find((el) => el.textContent?.includes(claim));
  const id = badge?.getAttribute("aria-describedby");
  return { badge, note: id ? doc.getElementById(id) : null };
}

const product = { id: "11", name: "Linen Shirt", in_stock: true, units_sold: 12, revenue: 1_200, price: 100, gateway_classification: "Gateway" };

const card = (ready: boolean, scope?: string, isTopGateway = true) => (
  <ProductCard
    product={product}
    isTopGateway={isTopGateway}
    topGatewayReady={ready}
    topGatewayScope={scope}
    label={{ text: "12 units sold", tone: "brand" }}
    priceLabel="$100"
    revenueLabel="$1,200"
    onCreateCampaign={() => {}}
  />
);

describe("the top Gateway candidate's scope is disclosed accessibly (R-OT3)", () => {
  it("product card: a visible note, linked from the badge, and no title-only disclosure", () => {
    const doc = render(card(true, SCOPE));
    const { badge, note } = describedScope(doc, "Top Gateway Candidate");
    expect(badge).toBeDefined();
    expect(note?.tagName).toBe("P");
    expect(note?.textContent).toBe(SCOPE);
    expect(doc.querySelector("[title*='Ranked']")).toBeNull();
    expect(doc.body.textContent).not.toContain("#1");
  });

  it("product card: a candidate that needs review is labelled so, with the same scope", () => {
    const doc = render(card(false, SCOPE));
    const { badge, note } = describedScope(doc, "Top Candidate · Review First");
    expect(badge).toBeDefined();
    expect(note?.textContent).toBe(SCOPE);
    expect(doc.body.textContent).not.toContain("Top Gateway Candidate");
  });

  it("product card: no note and no rank claim on a product that is not the top candidate", () => {
    const doc = render(card(true, SCOPE, false));
    expect(doc.body.textContent).not.toContain(SCOPE);
    expect(doc.querySelector("[aria-describedby]")).toBeNull();
  });

  it("dashboard product card: a visible note, linked from the badge", () => {
    const doc = render(<ProductIntelCard product={product} currency="USD" isTopGateway topGatewayReady topGatewayScope={SCOPE} />);
    const { badge, note } = describedScope(doc, "Top Gateway Candidate");
    expect(badge).toBeDefined();
    expect(note?.textContent).toBe(SCOPE);
    expect(doc.querySelector("[title*='Ranked']")).toBeNull();
  });

  it("dashboard product card: no scope note for a sold-out product, which never carries the rank badge", () => {
    const doc = render(<ProductIntelCard product={{ ...product, in_stock: false }} currency="USD" isTopGateway topGatewayReady topGatewayScope={SCOPE} />);
    expect(doc.body.textContent).not.toContain(SCOPE);
  });

  it("dashboard hero: the top-candidate chip is described by a visible caption", () => {
    const doc = render(
      <CommandCenterHero
        storeName="Shop" readiness="ready" subtext="…" healthScore={80} onSync={() => {}}
        topProduct="Linen Shirt" topProductReady={false} topProductScope={SCOPE}
      />,
    );
    const { badge, note } = describedScope(doc, "Top Gateway candidate, review first");
    expect(badge?.textContent).toContain("Linen Shirt");
    expect(note?.tagName).toBe("P");
    expect(note?.textContent).toBe(SCOPE);
    expect(doc.querySelector("[title*='Ranked']")).toBeNull();
  });
});
