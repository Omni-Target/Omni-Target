import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { captureVideoFrames, isVideoMedia } from "@/lib/campaigns/media";

describe("isVideoMedia", () => {
  it("detects a video by file MIME type", () => {
    const file = new File([], "clip.mp4", { type: "video/mp4" });
    expect(isVideoMedia(file, "")).toBe(true);
  });

  it("treats an image file as non-video", () => {
    const file = new File([], "pic.png", { type: "image/png" });
    expect(isVideoMedia(file, "")).toBe(false);
  });

  it("detects a video by URL extension, with or without a query string", () => {
    expect(isVideoMedia(null, "https://cdn.example.com/a.mp4")).toBe(true);
    expect(isVideoMedia(null, "https://cdn.example.com/a.mov?token=123")).toBe(
      true,
    );
    expect(isVideoMedia(null, "https://cdn.example.com/a.webm")).toBe(true);
  });

  it("returns false for an image URL and for empty input", () => {
    expect(isVideoMedia(null, "https://cdn.example.com/a.jpg")).toBe(false);
    expect(isVideoMedia(null, "")).toBe(false);
  });
});

describe("captureVideoFrames", () => {
  /** What a browser does with a video: it tells its size and length once loaded, and shows a moment once it is asked for. */
  class FakeVideo extends EventTarget {
    static size = { videoWidth: 1080, videoHeight: 1920, duration: 20 };
    static unreadable = false;
    videoWidth = 0; videoHeight = 0; duration = NaN; shown = -1;
    load = vi.fn();
    removeAttribute = vi.fn();
    set src(_: string) { setTimeout(() => { if (FakeVideo.unreadable) this.dispatchEvent(new Event("error")); else { Object.assign(this, FakeVideo.size); this.dispatchEvent(new Event("loadedmetadata")); } }); }
    set currentTime(at: number) { setTimeout(() => { this.shown = at; this.dispatchEvent(new Event("seeked")); }); }
  }
  const drawn: number[] = [];
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: (video: FakeVideo) => drawn.push(video.shown) }), toBlob: vi.fn() };
  const file = new File(["video"], "reel.mp4", { type: "video/mp4" });
  const revoked = vi.fn();

  beforeEach(() => {
    drawn.length = 0;
    FakeVideo.unreadable = false;
    FakeVideo.size = { videoWidth: 1080, videoHeight: 1920, duration: 20 };
    canvas.toBlob.mockReset().mockImplementation((give: (blob: Blob | null) => void, type: string) => give(new Blob([`frame ${drawn.length - 1}`], { type })));
    vi.spyOn(document, "createElement").mockImplementation(((name: string) => (name === "video" ? new FakeVideo() : canvas)) as never);
    URL.createObjectURL = () => "blob:local";
    URL.revokeObjectURL = revoked.mockReset();
  });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  it("takes ten frames across the whole video, in order, each once it is really shown, no larger than they need to be", async () => {
    const frames = await captureVideoFrames(file);
    expect(drawn).toEqual([0.001, 2, 4, 6, 8, 10, 12, 14, 16, 18]);
    expect(await Promise.all(frames.map((frame) => frame.text()))).toEqual(Array.from({ length: 10 }, (_, index) => `frame ${index}`));
    expect(frames.every((frame) => frame.type === "image/jpeg")).toBe(true);
    expect([canvas.width, canvas.height]).toEqual([675, 1200]);
    expect(revoked).toHaveBeenCalledWith("blob:local");
  });

  it("does not enlarge a small video", async () => {
    FakeVideo.size = { videoWidth: 640, videoHeight: 360, duration: 20 };
    await captureVideoFrames(file);
    expect([canvas.width, canvas.height]).toEqual([640, 360]);
  });

  it.each([
    ["the browser cannot open it", () => { FakeVideo.unreadable = true; }],
    ["it has sound but no picture the browser can show", () => { FakeVideo.size = { videoWidth: 0, videoHeight: 0, duration: 20 }; }],
    ["its length is not known", () => { FakeVideo.size = { videoWidth: 640, videoHeight: 360, duration: Infinity }; }],
    ["a frame cannot be stored", () => { canvas.toBlob.mockImplementation((give: (blob: Blob | null) => void) => give(null)); }],
  ])("fails, and lets the file go, when %s", async (_when, arrange) => {
    arrange();
    await expect(captureVideoFrames(file)).rejects.toThrow();
    expect(revoked).toHaveBeenCalledTimes(1);
  });

  it("does not wait for ever for a moment the browser never shows", async () => {
    vi.useFakeTimers();
    vi.spyOn(FakeVideo.prototype, "currentTime", "set").mockImplementation(() => undefined);
    const outcome = captureVideoFrames(file).catch((error: Error) => error.message);
    await vi.advanceTimersByTimeAsync(11_000);
    expect(await outcome).toBe("the browser cannot read the video");
  });
});
