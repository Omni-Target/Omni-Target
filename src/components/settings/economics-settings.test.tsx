import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MERCHANT_INPUT_KEYS } from "@/modules/economics/inputs";
import { EconomicsSettings } from "./economics-settings";

const saved = (key: string, value: number, state: "merchant_entered" | "confirmed_none" | "merchant_estimate") => ({ key, value, state, entered_at: "2026-12-28T10:00:00Z" });
/** One field: from its label to the next one that names an input. */
const field = (html: string, label: string) => html.slice(html.indexOf(`>${label}`)).split("<label for=")[0];

describe("costs and limits in settings", () => {
  it("says that costs are optional, that a blank is unknown, and the one amount a starter budget needs", () => {
    const html = renderToStaticMarkup(<EconomicsSettings initial={{ currency: "USD", inputs: [] }} />);
    for (const text of ["Optional. With these, your budget recommendations can take profit into account.", "we treat it as unknown, never as zero", "For a starter budget, one amount is enough: the most for one product test."]) expect(html).toContain(text);
    expect(html).not.toMatch(/no recommendation is made|no budget amount is recommended/);
    expect(html).toContain("Tax included in your prices");
    expect(MERCHANT_INPUT_KEYS).toContain("price_tax_rate");
  });

  it("shows an entered 0, \"Doesn't apply\" and a blank as three different answers", () => {
    const html = renderToStaticMarkup(<EconomicsSettings initial={{ currency: "USD", inputs: [saved("payment_fixed_fee", 0, "merchant_entered"), saved("selling_fee_rate", 0, "confirmed_none"), saved("price_tax_rate", 0.2, "merchant_entered")] }} />);
    const [zero, none, blank, tax] = ["Fixed payment fee per order", "Other selling fees", "Shipping cost per order", "Tax included in your prices"].map((label) => field(html, label));
    expect(zero).toContain('value="0"');
    expect(zero).not.toContain('checked=""');
    expect(none).toContain('checked=""');
    expect(none).toContain('value=""');
    expect(blank).toContain('value=""');
    expect(blank).not.toContain('checked=""');
    expect(tax).toContain('value="20"');
  });
});
