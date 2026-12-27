import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReviewStep } from "./review-step";

// The writer's note on the review step (Phase 6, task 5; D7): shown when there is one, absent when there is none.
const noop = () => {};
const render = (copywriterNote: string | null, leftOut?: string[]) => renderToStaticMarkup(
  <ReviewStep
    generatedCopy={{ headline: "Wide-leg linen", primaryText: "Linen pants. Cut wide.", description: "Linen pants", cta: "Shop Now", copywriterNote }}
    previewPlatform="facebook" onPlatformChange={noop} brandName="KASA" mediaCloudUrl="" isVideo={false} selectedCta="Shop Now" onSelectCta={noop}
    resolvedStoreDomain="example.com" copiedField={null} onCopy={noop} regenerateCount={0} variations={[]} selectedVariationIndex={0}
    onSelectVariation={noop} onUploadDifferent={noop} onRegenerate={noop} onStartOver={noop} onGenerateBrief={noop} leftOut={leftOut}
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
