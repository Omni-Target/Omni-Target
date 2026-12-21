import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import type { GatewayReadiness } from "@/lib/gateway-decision";
import { CommandCenterHero } from "./dashboard/command-center-hero";
import { ProductIntelCard } from "./dashboard/product-intel-card";
import { ProductCard } from "./products/product-card";

// OT-ONEOFF-01 PR A, R-OT3: the scope of a top Gateway candidate is visible text on every device, not a hover title,
// the badge that claims the rank points at it, and the badge states the candidate's readiness as it is: a planning
// candidate, review first, or unknown.

const SCOPE =
  "Ranked first among 4 in-stock Gateway candidates in your latest store snapshot of 1,000 products (2,400 active products in your catalogue; the rest were not ranked). The rank uses your store's sales and stock data only; it is not a Meta ad-policy check.";

const render = (element: ReactElement) => new DOMParser().parseFromString(renderToStaticMarkup(element), "text/html");

/** The element the claim describes itself by, if any: its text must be the scope sentence. */
function describedScope(doc: Document, claim: string) {
  const badge = [...doc.querySelectorAll("[aria-describedby]")].find((el) => el.textContent?.includes(claim));
  const id = badge?.getAttribute("aria-describedby");
  return { badge, note: id ? doc.getElementById(id) : null };
}

/** Shown to everyone: a paragraph that is not hidden, not screen-reader-only, and not a title. */
function expectVisibleNote(note: Element | null) {
  expect(note?.tagName).toBe("P");
  expect(note?.textContent).toBe(SCOPE);
  expect(note?.getAttribute("class") ?? "").not.toMatch(/\b(sr-only|hidden|invisible)\b/);
  expect(note?.hasAttribute("hidden")).toBe(false);
  expect(note?.getAttribute("aria-hidden")).toBeNull();
}

const product = { id: "11", name: "Linen Shirt", in_stock: true, units_sold: 12, revenue: 1_200, price: 100, gateway_classification: "Gateway" };

const card = (readiness: GatewayReadiness | undefined, scope?: string, isTopGateway = true) => (
  <ProductCard
    product={product}
    isTopGateway={isTopGateway}
    topGatewayReadiness={readiness}
    topGatewayScope={scope}
    label={{ text: "12 units sold", tone: "brand" }}
    priceLabel="$100"
    revenueLabel="$1,200"
    onCreateCampaign={() => {}}
  />
);

describe("the top Gateway candidate's scope is disclosed accessibly (R-OT3)", () => {
  it("product card: a visible note, linked from the badge, and no title-only disclosure", () => {
    const doc = render(card("planning_candidate", SCOPE));
    const { badge, note } = describedScope(doc, "Top Gateway Candidate");
    expect(badge).toBeDefined();
    expectVisibleNote(note);
    expect(doc.querySelector("[title]")).toBeNull();
    expect(doc.body.textContent).not.toMatch(/#1|eligible/i);
  });

  it("product card: review first and unknown readiness are labelled apart, never as a Top Gateway Candidate", () => {
    const review = render(card("review", SCOPE));
    expectVisibleNote(describedScope(review, "Top Candidate · Review First").note);
    expect(review.body.textContent).not.toContain("Top Gateway Candidate");
    for (const readiness of [null, undefined]) {
      const unknown = render(card(readiness, SCOPE));
      expectVisibleNote(describedScope(unknown, "Top Candidate · Readiness Unknown").note);
      expect(unknown.body.textContent).not.toMatch(/Top Gateway Candidate|Review First/);
    }
  });

  it("product card: no note and no rank claim on a product that is not the top candidate", () => {
    const doc = render(card("planning_candidate", SCOPE, false));
    expect(doc.body.textContent).not.toContain(SCOPE);
    expect(doc.querySelector("[aria-describedby]")).toBeNull();
  });

  it("dashboard product card: a visible note, linked from the badge, with each readiness label", () => {
    const labels: Array<[GatewayReadiness, string]> = [
      ["planning_candidate", "Top Gateway Candidate"],
      ["review", "Top Candidate · Review First"],
      [null, "Top Candidate · Readiness Unknown"],
    ];
    for (const [readiness, label] of labels) {
      const doc = render(<ProductIntelCard product={product} currency="USD" isTopGateway topGatewayReadiness={readiness} topGatewayScope={SCOPE} />);
      const { badge, note } = describedScope(doc, label);
      expect(badge).toBeDefined();
      expectVisibleNote(note);
      expect(doc.querySelector("[title*='Ranked']")).toBeNull();
    }
  });

  it("dashboard product card: no scope note for a sold-out product, which never carries the rank badge", () => {
    const doc = render(<ProductIntelCard product={{ ...product, in_stock: false }} currency="USD" isTopGateway topGatewayReadiness="planning_candidate" topGatewayScope={SCOPE} />);
    expect(doc.body.textContent).not.toContain(SCOPE);
  });

  it("dashboard hero: the top-candidate chip is described by a visible caption, and says review first or readiness unknown", () => {
    const hero = (readiness: GatewayReadiness) =>
      render(
        <CommandCenterHero
          storeName="Shop" readiness="ready" subtext="…" healthScore={80} onSync={() => {}}
          topProduct="Linen Shirt" topProductReadiness={readiness} topProductScope={SCOPE}
        />,
      );
    const review = describedScope(hero("review"), "Top Gateway candidate, review first");
    expect(review.badge?.textContent).toContain("Linen Shirt");
    expectVisibleNote(review.note);
    const unknown = hero(null);
    expectVisibleNote(describedScope(unknown, "Top Gateway candidate, readiness unknown").note);
    expect(unknown.querySelector("[title*='Ranked']")).toBeNull();
    expect(describedScope(hero("planning_candidate"), "Top Gateway candidate").badge?.textContent).not.toMatch(/review first|unknown/);
  });
});
