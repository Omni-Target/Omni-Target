import { describe, expect, it } from "vitest";
import { campaignDraft } from "./campaign-draft";

describe("handing a product to Brief Studio", () => {
  it("calls a product new only when its sales are known to be few", () => {
    expect(campaignDraft({ id: "1", name: "Mug", units_sold: 0 }).is_new_launch).toBe(true);
    expect(campaignDraft({ id: "1", name: "Mug", units_sold: 12 }).is_new_launch).toBe(false);
    expect(campaignDraft({ id: "1", name: "Mug", units_sold: null }).is_new_launch).toBe(false);
    expect(campaignDraft({ id: "1", name: "Mug" }).is_new_launch).toBe(false);
  });
  it("carries no role that was not worked out", () => {
    expect(campaignDraft({ id: "1", name: "Mug" })).toMatchObject({ product_id: "1", gateway_classification: "", product_price: "", product_variants: "" });
  });
});
