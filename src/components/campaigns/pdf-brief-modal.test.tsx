import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BriefPDFParams } from "@/lib/brief-pdf-types";
import { PdfBriefModal } from "./pdf-brief-modal";

let root: Root;
let host: HTMLElement;
const send = vi.fn();
const PARAMS = { brandName: "Shop", productName: "Tee" } as BriefPDFParams;
const button = (label: string) => [...document.querySelectorAll("button")].find((one) => one.textContent?.includes(label));
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", send.mockReset());
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const show = () => act(async () => root.render(<PdfBriefModal open brief={{ campaignId: "c-1", versionId: "v-1" }} params={PARAMS} onFinalize={() => {}} />));
const REFUSED = () => Response.json({ error: "Keep, edit or remove the text first.", code: "photo_review_needed" }, { status: 409 });

it("names the saved brief, and says why the server refuses it (D24)", async () => {
  send.mockImplementation(async () => REFUSED());
  await show();
  expect(send.mock.calls[0][0]).toBe("/api/campaigns/pdf?embed=1");
  expect(JSON.parse(send.mock.calls[0][1].body)).toEqual({ ...PARAMS, campaignId: "c-1", versionId: "v-1" });
  expect(document.body.textContent).toContain("Keep, edit or remove the text first.");
  expect(document.querySelector("iframe")).toBeNull();
});

it("never prints what it showed when the download is refused", async () => {
  send.mockResolvedValueOnce(new Response("<!DOCTYPE html><p>the ad</p>")).mockResolvedValueOnce(REFUSED());
  await show();
  const frame = document.querySelector("iframe")!;
  const print = vi.fn();
  frame.contentWindow!.print = print;
  await act(async () => button("Download")!.click());
  expect(print).not.toHaveBeenCalled();
  expect(document.querySelector("iframe")).toBeNull();
  expect(document.body.textContent).toContain("Keep, edit or remove the text first.");
});
