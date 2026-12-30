import { describe, expect, it } from "vitest";
import { campaignDraft } from "@/lib/campaign-draft";
import { answersFromDraft, askedFor, inShort, NO_ANSWERS, parseAnswers, sentenceOf } from "./answers";

const candle = { id: "9001", name: "Fig & Cedar Candle", description: "Soy wax candle.", image_url: "https://cdn.shopify.com/candle.jpg" };

describe("the merchant's answers", () => {
  it("suggests the rest once a product is chosen, and says which answers are the merchant's own", () => {
    expect(sentenceOf(NO_ANSWERS, null, "product")).toMatchObject({ product: { look: "active", words: "pick a product" }, goal: { look: "open" }, media: { look: "open", words: "a picture" } });
    expect(sentenceOf({ ...NO_ANSWERS, productId: "9001", voice: "warm" }, candle, null)).toEqual({
      product: { look: "chosen", words: "Fig & Cedar Candle" }, goal: { look: "suggested", words: "drive website sales" }, voice: { look: "chosen", words: "a warm voice" }, media: { look: "suggested", words: "the Shopify photo" },
    });
  });

  it("asks with the product's ID, its Shopify words and photo, and the values the server knows", () => {
    expect(askedFor({ ...NO_ANSWERS, productId: "9001" }, candle, "Tansy & Vale")).toEqual({
      brandName: "Tansy & Vale", productId: "9001", merchantDescription: "Soy wax candle.", campaignGoal: "Drive Website Sales", tonePreference: "Let AI decide", imageUrl: "https://cdn.shopify.com/candle.jpg",
    });
    const own = askedFor({ ...NO_ANSWERS, goal: "return", media: { kind: "own", url: "https://files.test/a.mp4", name: "a.mp4", video: true }, words: "Poured by hand." }, candle, "Tansy & Vale");
    expect(own).toMatchObject({ campaignGoal: "Retarget Past Visitors", imageUrl: "https://files.test/a.mp4", merchantDescription: "Poured by hand." });
  });

  it("writes words only for a product without a picture, and never promises a photo it does not have", () => {
    const bare = { ...candle, image_url: "" };
    expect(askedFor(NO_ANSWERS, bare, "T").imageUrl).toBeNull();
    expect(sentenceOf(NO_ANSWERS, bare, null).media.words).toBe("no picture");
    expect(inShort(NO_ANSWERS, bare)).toBe("Website sales, our choice of voice, no picture");
  });

  it("takes the product another page handed over", () => {
    expect(answersFromDraft(JSON.stringify(campaignDraft(candle, { goal: "Grow Brand Awareness", tone: "Bold & Direct" })))).toEqual({ ...NO_ANSWERS, productId: "9001", goal: "awareness", voice: "bold" });
    expect(answersFromDraft("not json")).toBeNull();
    expect(answersFromDraft(JSON.stringify({ product_name: "By name alone" }))).toBeNull();
  });

  it("gives kept answers back to the same person only, and drops what does not hold", () => {
    const kept = JSON.stringify({ userId: "u1", answers: { productId: "9001", goal: "sales", voice: "loud", media: { kind: "own", url: "javascript:alert(1)", name: "x", video: false }, words: 4 } });
    expect(parseAnswers(kept, "u1")).toEqual({ ...NO_ANSWERS, productId: "9001", goal: "sales" });
    expect(parseAnswers(kept, "u2")).toBeNull();
    expect(parseAnswers(null, "u1")).toBeNull();
  });
});
