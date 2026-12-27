import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { confirmationLines, merchantChecks, needsConfirmation, MAX_MERCHANT_CHECKS } from "@/lib/meta-confirmation";
import { MetaConfirmation, useMetaConfirmation } from "./meta-confirmation";

const CHECK = "Nothing in the ad makes people feel bad about their body, looks or hygiene.";
const BRIEF = { policy: { merchant_checks: [{ rule: "no_inferiority_statements", text: CHECK }] } };

describe("what a saved version asks its creator to confirm", () => {
  it("is what the version recorded, and nothing for a brief without such a rule or without a record", () => {
    expect(merchantChecks(BRIEF)).toEqual([CHECK]);
    for (const brief of [null, undefined, {}, { policy: null }, { policy: { merchant_checks: "x" } }, { policy: { merchant_checks: [null, {}, { text: 1 }] } }]) expect(merchantChecks(brief)).toEqual([]);
    expect(merchantChecks({ policy: { merchant_checks: Array.from({ length: 40 }, () => ({ text: CHECK })) } })).toHaveLength(MAX_MERCHANT_CHECKS);
  });

  it("is needed until it is recorded", () => {
    expect(needsConfirmation({ brief_data: BRIEF })).toBe(true);
    expect(needsConfirmation({ brief_data: BRIEF, policy_acknowledgement: { by: "user-1" } })).toBe(false);
    expect(needsConfirmation({ brief_data: {} })).toBe(false);
  });

  it("is said in the copied text and the PDF, never as Meta's approval", () => {
    expect(confirmationLines([], true)).toEqual([]);
    expect(confirmationLines([CHECK], false)).toEqual([CHECK, "Not confirmed yet."]);
    expect(confirmationLines([CHECK], true).join(" ")).toContain("not Meta's approval");
  });
});

describe("the notice", () => {
  it("names each point, asks for the confirmation, then says whose word it is", () => {
    const before = renderToStaticMarkup(<MetaConfirmation checks={[CHECK]} confirmed={false} onConfirm={() => {}} />);
    for (const words of [CHECK, "can&#x27;t read these points", "I&#x27;ve checked these points"]) expect(before).toContain(words);
    const after = renderToStaticMarkup(<MetaConfirmation checks={[CHECK]} confirmed onConfirm={() => {}} />);
    expect(after).toContain("your own check, not Meta&#x27;s approval");
    expect(after).not.toContain("<button");
    expect(renderToStaticMarkup(<MetaConfirmation checks={[]} confirmed={false} onConfirm={() => {}} />)).toBe("");
  });
});

describe("confirming", () => {
  let root: Root;
  let host: HTMLElement;
  const send = vi.fn();
  function Page({ saved }: { saved: boolean }) {
    const confirmation = useMetaConfirmation();
    return (
      <>
        <MetaConfirmation checks={[CHECK]} confirmed={confirmation.isConfirmed("v-1", saved)} busy={confirmation.busy} error={confirmation.error} onConfirm={() => void confirmation.confirm("c-1", "v-1")} />
        <button id="hooks" onClick={() => confirmation.hooksChanged("v-1")}>New hooks</button>
      </>
    );
  }
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", send.mockReset().mockResolvedValue(new Response("{}", { status: 200 })));
    host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const show = (saved: boolean) => act(async () => root.render(<Page saved={saved} />));
  const click = (selector: string) => act(async () => { host.querySelector<HTMLButtonElement>(selector)!.click(); });
  const confirmButton = () => host.querySelector('[role="note"] button');

  it("saves it for the version and shows it as confirmed", async () => {
    await show(false);
    await click('[role="note"] button');
    expect(send).toHaveBeenCalledWith("/api/campaigns/c-1/acknowledge", expect.objectContaining({ method: "POST", body: JSON.stringify({ versionId: "v-1" }) }));
    expect(confirmButton()).toBeNull();
  });

  it("stays open, and says so, when it could not be saved", async () => {
    send.mockResolvedValue(new Response("{}", { status: 503 }));
    await show(false);
    await click('[role="note"] button');
    expect(confirmButton()).not.toBeNull();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Your confirmation could not be saved. Please try again.");
  });

  it("is asked for again when the hooks were written again, even for a version that was confirmed", async () => {
    await show(true);
    expect(confirmButton()).toBeNull();
    await click("#hooks");
    expect(confirmButton()).not.toBeNull();
  });
});
