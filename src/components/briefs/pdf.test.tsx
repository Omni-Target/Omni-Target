import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/toast";
import type { BriefPDFParams } from "@/lib/brief-pdf-types";
import { PdfPreview, usePdfFile } from "./pdf";

let root: Root, host: HTMLElement;
const send = vi.fn(), onClose = vi.fn();
const BRIEF = { campaignId: "c-1", versionId: "v-1", params: { brandName: "Shop", productName: "Tee" } as BriefPDFParams };
const button = (label: string) => [...document.querySelectorAll("button")].find((one) => one.textContent?.includes(label));
const Page = () => <PdfPreview brief={BRIEF} file={usePdfFile(BRIEF)} onClose={onClose} />;
const show = () => act(async () => root.render(<ToastProvider><Page /></ToastProvider>));
const refused = () => Response.json({ error: "Keep, edit or remove the text first.", code: "photo_review_needed" }, { status: 409 });
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", send.mockReset());
  onClose.mockReset();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it("names the saved brief, and says why the server refuses it (D24)", async () => {
  send.mockImplementation(async () => refused());
  await show();
  expect(send.mock.calls[0][0]).toBe("/api/campaigns/pdf?embed=1");
  expect(JSON.parse(send.mock.calls[0][1].body)).toEqual({ ...BRIEF.params, campaignId: "c-1", versionId: "v-1" });
  expect(document.body.textContent).toContain("Keep, edit or remove the text first.");
  expect(document.querySelector("iframe")).toBeNull();
  expect(button("Print")!.disabled && button("Download PDF")!.disabled).toBe(true);
});

it("never leaves a page to print once the download is refused", async () => {
  send.mockResolvedValueOnce(new Response("<!DOCTYPE html><p>the ad</p>")).mockResolvedValueOnce(refused());
  await show();
  expect(document.querySelector("iframe")!.getAttribute("sandbox")).not.toContain("allow-scripts");
  await act(async () => button("Download PDF")!.click());
  expect(document.querySelector("iframe")).toBeNull();
  expect(button("Print")!.disabled).toBe(true);
  expect(document.body.textContent).toContain("Keep, edit or remove the text first.");
});

it("offers to try again when our side failed, shows none of its words, and closes on Escape (M5)", async () => {
  send.mockResolvedValueOnce(Response.json({ error: "connect ECONNREFUSED" }, { status: 500 })).mockResolvedValueOnce(new Response("<!DOCTYPE html><p>the ad</p>"));
  await show();
  expect(document.body.textContent).toContain("Your brief is safe. The problem is on our side.");
  expect(document.body.textContent).not.toContain("ECONNREFUSED");
  await act(async () => button("Try again")!.click());
  expect(document.querySelector("iframe")).not.toBeNull();
  expect(document.querySelector('[role="dialog"]')!.getAttribute("aria-modal")).toBe("true");
  await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
  expect(onClose).toHaveBeenCalled();
});
