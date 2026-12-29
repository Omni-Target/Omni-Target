import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { MetaConfirmationProps } from "../meta-confirmation";
import type { PhotoReviewProps } from "../photo-review";
import { ReviewStep } from "./review-step";

// The writer's note on the review step (Phase 6, task 5; D7): shown when there is one, absent when there is none.
const noop = () => {};
const HOOKS = [{ angle: "Problem / Friction", visual_cue: "The cut in motion.", on_screen_text: "Room to move.", primary_text_hook: "See it move." }];
const render = (copywriterNote: string | null, leftOut?: string[], confirmation?: MetaConfirmationProps, photoReview?: PhotoReviewProps) => renderToStaticMarkup(
  <ReviewStep
    generatedCopy={{ headline: "Wide-leg linen", primaryText: "Linen pants. Cut wide.", description: "Linen pants", cta: "Shop Now", copywriterNote }}
    previewPlatform="facebook" onPlatformChange={noop} brandName="KASA" mediaCloudUrl="" isVideo={false} selectedCta="Shop Now" onSelectCta={noop}
    resolvedStoreDomain="example.com" copiedField={null} onCopy={noop} regenerateCount={0} variations={[]} selectedVariationIndex={0}
    onSelectVariation={noop} onUploadDifferent={noop} onRegenerate={noop} onStartOver={noop} onGenerateBrief={noop} hooks={HOOKS} hooksGenerationStatus="generated" leftOut={leftOut} confirmation={confirmation} photoReview={photoReview}
  />,
);

describe("the writer's note", () => {
  it("is shown as the model wrote it", () => {
    const html = render("Leads on the cut.");
    expect(html).toContain("Why this approach");
    expect(html).toContain("Leads on the cut.");
  });

  it("is absent, heading included, when there is none", () => {
    for (const missing of [null, ""]) {
      const html = render(missing);
      expect(html).toContain("Wide-leg linen");
      expect(html).not.toContain("Why this approach");
      expect(html).not.toMatch(/Written to catch/);
    }
  });
});

// Phase 6, task 6: the first place the merchant sees the copy also says what was left out of it.
describe("what the ad leaves out", () => {
  it("is listed when something was, and the notice is absent otherwise", () => {
    const html = render(null, ["“waterproof” in the primary text. We could not match this to your product details or notes."]);
    expect(html).toContain("Left out of this ad");
    expect(html).toContain("“waterproof” in the primary text.");
    for (const none of [undefined, []]) expect(render(null, none)).not.toContain("Left out of this ad");
  });
});

// Owner decision RA-5: a brief with a rule no computer checked is not used before the merchant confirms it.
describe("the points of Meta's rules the merchant confirms", () => {
  const confirmation = (over: Partial<MetaConfirmationProps> = {}): MetaConfirmationProps => ({ checks: ["Nothing in the ad makes people feel bad."], confirmed: false, onConfirm: noop, ...over });
  const photo = (open: PhotoReviewProps["review"]["open"]): PhotoReviewProps => ({ review: { open, decisions: [] }, photoUrl: null, onDecide: noop,
    ad: { headline: "Wide-leg linen", primaryText: "Linen pants. Cut wide.", description: "Linen pants", copywriterNote: null, hooks: HOOKS } });
  const copyButtons = (html: string) => (html.match(/<button[^>]*>(?:(?!<\/button>).)*<\/button>/g) ?? []).filter((tag) => /aria-label="Copy |Copy hook/.test(tag)).map((tag) => tag.includes("disabled=\"\""));

  it("hold back every copy button until then, and none when there is nothing to confirm", () => {
    const waiting = copyButtons(render(null, undefined, confirmation()));
    expect(waiting).toHaveLength(4); // the three texts and the hook
    expect(waiting.every(Boolean)).toBe(true);
    for (const free of [confirmation({ confirmed: true }), confirmation({ checks: [] }), undefined]) expect(copyButtons(render(null, undefined, free)).some(Boolean)).toBe(false);
  });

  it("so does an open question about the photo, and nothing once it is answered (D24)", () => {
    const finding = { line: "primaryText", quote: "Cut wide", kind: "contradicts_photo", certain: "no", why: "The photo shows a slim cut." } as const;
    const html = render(null, undefined, undefined, photo([{ findings: [finding], place: { field: "primaryText", text: "Cut wide." }, choices: [] }]));
    expect(copyButtons(html)).toEqual([true, true, true, true]);
    for (const words of ["Check this against your photo", "Cut wide.", "The photo shows a slim cut.", "Keep this text", "Remove this text"]) expect(html).toContain(words);
    const free = render(null, undefined, undefined, photo([]));
    expect(copyButtons(free).some(Boolean)).toBe(false);
    expect(free).not.toContain("Check this against your photo");
    // The answer can change the text, so Meta's points are confirmed after it.
    const both = (open: PhotoReviewProps["review"]["open"]) => render(null, undefined, confirmation(), photo(open));
    expect(both([{ findings: [finding], place: null, choices: [] }])).toMatch(/<button[^>]*disabled=""[^>]*>[^<]*I&#x27;ve checked these points/);
    expect(both([])).not.toMatch(/<button[^>]*disabled=""[^>]*>[^<]*I&#x27;ve checked these points/);
  });
});
