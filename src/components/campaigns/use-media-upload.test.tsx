import { act, useEffect } from "react";
import type { ChangeEvent } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// What the merchant's photo or video goes through before a brief may use it. Reading the video itself is the browser's work
// (lib/campaigns/media.test.ts); here it gives ten frames, or fails.
const media = vi.hoisted(() => ({ frames: vi.fn(), dimensions: vi.fn() }));
vi.mock("@/lib/campaigns/media", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/campaigns/media")>()), captureVideoFrames: media.frames, extractMediaDimensions: media.dimensions,
}));

import { useMediaUpload, type UseMediaUploadResult } from "./use-media-upload";

const VIDEO = new File(["video"], "reel.mp4", { type: "video/mp4" });
const PHOTO = new File(["photo"], "pants.jpg", { type: "image/jpeg" });
const FRAMES = Array.from({ length: 10 }, (_, index) => new Blob([`frame ${index}`], { type: "image/jpeg" }));
const PUBLIC = "https://media.example.com/uploads/user_test/1-file";
const network = vi.fn();
let root: Root;
let hook: UseMediaUploadResult;
function Holder({ show }: { show: (current: UseMediaUploadResult) => void }) { const current = useMediaUpload(); useEffect(() => show(current)); return null; }
const choose = (file: File) => act(async () => { await hook.handleMediaSelect({ target: { files: [file] } } as unknown as ChangeEvent<HTMLInputElement>); });
const puts = () => network.mock.calls.filter(([, init]) => init.method === "PUT").map(([url, init]) => [url, init.headers["Content-Type"], init.body]);
const presigned = (frames: number) => Response.json({ presignedUrl: "https://put/file", publicUrl: PUBLIC, frameUploadUrls: Array.from({ length: frames }, (_, index) => `https://put/${index}`) });

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", network);
  URL.createObjectURL = () => "blob:local";
  media.frames.mockReset().mockResolvedValue(FRAMES);
  media.dimensions.mockReset().mockResolvedValue({ width: 1080, height: 1920, duration: 8 });
  // As the server does: places for frames only when the file is a video.
  network.mockReset().mockImplementation(async (url: string, init: { body: string }) =>
    (url === "/api/upload" ? presigned(JSON.parse(init.body).contentType.startsWith("video/") ? 10 : 0) : new Response(null, { status: 200 })));
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Holder show={(current) => { hook = current; }} />));
});
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); });

describe("choosing a video", () => {
  it("stores the video and its ten frames, each in its own place, and only then lets a brief use it", async () => {
    await choose(VIDEO);
    expect(puts()).toEqual([["https://put/file", "video/mp4", VIDEO], ...FRAMES.map((frame, index) => [`https://put/${index}`, "image/jpeg", frame])]);
    expect([hook.mediaCloudUrl, hook.uploadError, hook.isVideo, hook.isUploading]).toEqual([PUBLIC, "", true, false]);
  });

  it("that the browser cannot read says what to do, uploads nothing, and leaves nothing for a brief to use", async () => {
    await choose(PHOTO);
    expect(hook.mediaCloudUrl).toBe(PUBLIC);
    network.mockClear();
    media.frames.mockRejectedValue(new Error("the video has no readable pictures"));
    await choose(VIDEO);
    expect(network).not.toHaveBeenCalled();
    expect(hook.uploadError).toContain("Your browser could not read this video");
    expect([hook.mediaCloudUrl, hook.mediaPreviewUrl, hook.mediaFile, hook.isUploading]).toEqual(["", "", null, false]);
  });

  it.each([
    ["one frame is not stored", async (url: string) => (url === "/api/upload" ? presigned(10) : new Response(null, { status: url.endsWith("/4") ? 500 : 200 }))],
    ["the server prepares no places for the frames", async (url: string) => (url === "/api/upload" ? presigned(0) : new Response(null, { status: 200 }))],
    ["the server refuses the upload", async () => Response.json({ error: "Too many uploads." }, { status: 429 })],
  ])("is not given to a brief when %s", async (_when, answers) => {
    network.mockImplementation(answers);
    await choose(VIDEO);
    expect([hook.mediaCloudUrl, hook.mediaFile, hook.isUploading]).toEqual(["", null, false]);
    expect(hook.uploadError).not.toBe("");
  });
});

it("choosing a photo stores the photo alone", async () => {
  await choose(PHOTO);
  expect(media.frames).not.toHaveBeenCalled();
  expect(puts()).toEqual([["https://put/file", "image/jpeg", PHOTO]]);
  expect([hook.mediaCloudUrl, hook.uploadError, hook.isVideo]).toEqual([PUBLIC, "", false]);
});
