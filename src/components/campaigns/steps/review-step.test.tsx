import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReviewStep } from "./review-step";

// The writer's note on the review step (Phase 6, task 5; D7): shown when there is one, absent when there is none.
const noop = () => {};
const render = (copywriterNote: string | null) => renderToStaticMarkup(
  <ReviewStep
    generatedCopy={{ headline: "Wide-leg linen", primaryText: "Linen pants. Cut wide.", description: "Linen pants", cta: "Shop Now", copywriterNote }}
    previewPlatform="facebook" onPlatformChange={noop} brandName="KASA" mediaCloudUrl="" isVideo={false} selectedCta="Shop Now" onSelectCta={noop}
    resolvedStoreDomain="example.com" copiedField={null} onCopy={noop} regenerateCount={0} variations={[]} selectedVariationIndex={0}
    onSelectVariation={noop} onUploadDifferent={noop} onRegenerate={noop} onStartOver={noop} onGenerateBrief={noop}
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
