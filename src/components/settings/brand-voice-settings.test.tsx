import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEFAULT_BRAND_VOICE } from "@/modules/creative/brand-voice";
import { BrandVoiceSettings } from "./brand-voice-settings";

describe("brand voice in settings (task 9)", () => {
  it("shows the defaults: no em-dashes, no words, the tone left open", () => {
    const html = renderToStaticMarkup(<BrandVoiceSettings initial={DEFAULT_BRAND_VOICE} />);
    expect(html).toContain('<option value="" selected="">Let AI decide</option>');
    expect(html).not.toContain('checked=""');
  });

  it("shows what was saved, one word on each line", () => {
    const html = renderToStaticMarkup(<BrandVoiceSettings initial={{ emDashesAllowed: true, avoidedWords: ["cheap", "game changer"], defaultTone: "Minimal & Editorial" }} />);
    expect(html).toContain("cheap\ngame changer</textarea>");
    expect(html).toContain('checked=""');
    expect(html).toContain('<option value="Minimal &amp; Editorial" selected="">');
  });
});
