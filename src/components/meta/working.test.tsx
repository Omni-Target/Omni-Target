import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Sweep } from "@/components/ui/page-parts";
import { CheckedProduct } from "./scene";

describe("a check that is under way keeps moving", () => {
  it("shows a bar that moves, stays silent for screen readers and stops for people who want less motion", () => {
    const html = renderToStaticMarkup(<Sweep />);
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("animate-sweep");
    expect(html).toContain("motion-reduce:animate-none");
  });

  it("lets the shield on the picture pulse only while the answer is on its way", () => {
    const busy = renderToStaticMarkup(<CheckedProduct working state="unchecked" name="Snowboard" />);
    const done = renderToStaticMarkup(<CheckedProduct state="open" name="Snowboard" />);
    expect(busy).toContain("animate-pulse");
    expect(busy).toContain("motion-reduce:animate-none");
    expect(done).not.toContain("animate-pulse");
  });
});
