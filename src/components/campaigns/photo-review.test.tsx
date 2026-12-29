import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decide, photoReview, recordDecision, savedBrief, type SavedRow } from "@/lib/photo-review";
import { TSHIRT_COPY, TSHIRT_HOOKS, WAISTBAND_SENTENCE } from "@/modules/creative/__fixtures__/tshirt";
import { isPhotoLocked, PhotoReview, usePhotoDecision, type PhotoReviewProps } from "./photo-review";

const FINDING = { line: "primaryText", quote: "Your tee meets your waistband", kind: "contradicts_photo", certain: "no", why: "The photo shows bare skin between the hem and the waistband." } as const;
const PHOTO = "https://cdn.example.com/tee.jpg";
const row = (...doubts: unknown[]): SavedRow => ({ headline: TSHIRT_COPY.headline, primary_text: TSHIRT_COPY.primaryText, description: TSHIRT_COPY.description,
  brief_data: { creative_hooks: TSHIRT_HOOKS, corrections: { read: { doubts } } } });
const props = (version: SavedRow, change: Partial<PhotoReviewProps> = {}): PhotoReviewProps => {
  const brief = savedBrief({}, version);
  return { review: photoReview(brief), ad: brief.ad, photoUrl: PHOTO, onDecide: () => {}, ...change };
};
const html = (version: SavedRow, change?: Partial<PhotoReviewProps>) => renderToStaticMarkup(<PhotoReview {...props(version, change)} />);

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const button = (label: string) => [...host.querySelectorAll("button")].find((one) => one.textContent === label)!;
const click = (element: HTMLElement) => act(async () => element.click());
const type = (text: string) => act(async () => {
  const area = host.querySelector("textarea")!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, text);
  area.dispatchEvent(new Event("input", { bubbles: true }));
});

describe("the warning", () => {
  it("shows the exact text, where it is, what the check noticed and the photo", () => {
    const shown = html(row(FINDING));
    for (const words of [WAISTBAND_SENTENCE, "In the primary text", FINDING.why, PHOTO, "Until you answer, this ad can&#x27;t be copied, printed or downloaded."]) expect(shown).toContain(words);
    expect(shown).not.toContain("incredibly soft feel"); // the sentence beside it
    expect(isPhotoLocked(props(row(FINDING)))).toBe(true);
  });

  it("is absent without such a finding", () => {
    for (const version of [row(), row({ ...FINDING, kind: "customer_opinion" }), {}]) {
      expect(html(version)).toBe("");
      expect(isPhotoLocked(props(version))).toBe(false);
    }
    expect(isPhotoLocked(undefined)).toBe(false);
  });

  it("becomes a note of what the merchant decided", () => {
    const version = row(FINDING);
    const applied = decide(savedBrief({}, version), { finding: FINDING, decision: "remove", place: { field: "primaryText", text: WAISTBAND_SENTENCE }, text: null }, { by: "u", at: "t" });
    if (!applied.ok) throw new Error(applied.reason);
    const shown = html({ ...version, primary_text: applied.result.ad.primaryText, brief_data: recordDecision(version.brief_data, applied.result) });
    expect(shown).toContain(`Removed: “${WAISTBAND_SENTENCE}”`);
    expect(shown).not.toContain("<button");
  });
});

describe("the three answers", () => {
  const onDecide = vi.fn();
  const show = (version: SavedRow, change: Partial<PhotoReviewProps> = {}) => act(async () => root.render(<PhotoReview {...props(version, { onDecide, ...change })} />));
  const key = { line: FINDING.line, quote: FINDING.quote, why: FINDING.why };
  const place = { field: "primaryText", text: WAISTBAND_SENTENCE };
  beforeEach(() => onDecide.mockReset());

  it("are sent only by their own button; opening and closing the editor sends nothing", async () => {
    await show(row(FINDING));
    await click(button("Edit"));
    expect(host.querySelector("textarea")!.value).toBe(WAISTBAND_SENTENCE);
    await click(button("Cancel"));
    expect(onDecide).not.toHaveBeenCalled();
    await click(button("Keep this text"));
    await click(button("Remove this text"));
    await click(button("Edit"));
    await type("A hem below the waist.");
    await click(button("Save new text"));
    expect(onDecide.mock.calls.map(([request]) => request)).toEqual([
      { finding: key, decision: "keep", place, text: null }, { finding: key, decision: "remove", place, text: null }, { finding: key, decision: "edit", place, text: "A hem below the waist." }]);
  });

  it("say why a needed text cannot be removed, and show why an answer was refused", async () => {
    await show(row({ ...FINDING, line: "headline", quote: "below your natural waist" }), { messages: ["“waterproof”: We could not match this."] });
    expect(button("Remove this text").disabled).toBe(true);
    expect(host.textContent).toContain("The ad needs this text, so it cannot be left empty.");
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("“waterproof”");
  });

  it("without one clear place, need the merchant to choose the sentence, or keep the ad", async () => {
    await show(row({ ...FINDING, quote: "a belt you can see" }));
    expect([button("Edit").disabled, button("Remove this text").disabled, button("Keep the ad as it is").disabled]).toEqual([true, true, false]);
    await click(button("Keep the ad as it is"));
    await click(host.querySelectorAll("input")[0]);
    await click(button("Remove this text"));
    expect(onDecide.mock.calls.map(([{ decision, place: chosen }]) => [decision, chosen])).toEqual([["keep", null], ["remove", place]]);
  });
});

describe("sending an answer", () => {
  const send = vi.fn();
  const onSaved = vi.fn();
  function Page() {
    const { busy, messagesFor, decide: answer } = usePhotoDecision(onSaved);
    return <><button onClick={() => void answer("c-1", "v-1", { finding: FINDING, decision: "keep", place: null, text: null })}>Send</button><p>{busy ? "busy" : [...messagesFor("v-1"), "|", ...messagesFor("v-2")].join("")}</p></>;
  }
  beforeEach(async () => { onSaved.mockReset(); vi.stubGlobal("fetch", send.mockReset()); await act(async () => root.render(<Page />)); });

  it("hands over the brief as it was saved", async () => {
    send.mockResolvedValue(Response.json({ ok: true, saved: { photo_review: {} } }));
    await click(button("Send"));
    expect(send.mock.calls[0][0]).toBe("/api/campaigns/c-1/photo-review");
    expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({ versionId: "v-1", decision: "keep", place: null });
    expect(onSaved).toHaveBeenCalledWith("v-1", { photo_review: {} });
  });

  it("shows the reasons on the version they are about, and saves nothing", async () => {
    send.mockResolvedValue(Response.json({ error: "One.", messages: ["One."] }, { status: 422 }));
    await click(button("Send"));
    expect(host.querySelector("p")!.textContent).toBe("One.|");
    send.mockRejectedValue(new Error("offline"));
    await click(button("Send"));
    expect(host.querySelector("p")!.textContent).toBe("Your answer could not be saved. Please try again.|");
    expect(onSaved).not.toHaveBeenCalled();
  });
});
