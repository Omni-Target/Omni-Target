// @vitest-environment node
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadBriefVisuals, photoToRead, UnreadableMediaError } from "./brief-media";
import { isVideoUrl, VIDEO_FRAME_PERCENTS, videoFramePath } from "./video-frames";

const HOST = "https://media.example.com";
const USER = "user_test";
const VIDEO = `${HOST}/uploads/${USER}/1766800000000-reel.mp4`;
const host = vi.fn();
const asked = () => host.mock.calls.map(([url]) => String(url));
const answer = (bytes: Buffer, type = "image/jpeg") => new Response(new Uint8Array(bytes), { headers: { "content-type": type } });
const missing = () => new Response("not found", { status: 404 });
const picture = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "#336699" } });
type Sent = { source: { media_type: string; data: string } };
const sizeOf = async (block: unknown) => { const { width, height, format } = await sharp(Buffer.from((block as Sent).source.data, "base64")).metadata(); return { width, height, format }; };

beforeEach(() => { vi.stubEnv("R2_PUBLIC_URL", HOST); host.mockReset(); vi.stubGlobal("fetch", host); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("a video", () => {
  it("is seen through the frames stored beside it, in order, the last one ending the cached part", async () => {
    const frame = await picture(20, 30).jpeg().toBuffer();
    host.mockImplementation(async () => answer(frame));
    const { kind, blocks } = await loadBriefVisuals(VIDEO, USER);
    expect([kind, blocks.length]).toEqual(["video", VIDEO_FRAME_PERCENTS.length]);
    expect(asked()).toEqual(VIDEO_FRAME_PERCENTS.map((_, index) => videoFramePath(VIDEO, index)));
    expect(blocks.map((block) => "cache_control" in block)).toEqual([...Array(9).fill(false), true]);
  });

  it("is tried once more for a frame that does not come, and given up when it does not come again", async () => {
    const frame = await picture(20, 30).jpeg().toBuffer();
    let failures = 1;
    host.mockImplementation(async (url: string) => (url.endsWith("/3.jpg") && failures-- > 0 ? missing() : answer(frame)));
    expect((await loadBriefVisuals(VIDEO, USER)).blocks).toHaveLength(10);
    failures = 2;
    const error = await loadBriefVisuals(VIDEO, USER).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(UnreadableMediaError);
    expect((error as UnreadableMediaError).notice).toMatch(/^Your video could not be read.*No credit was charged\.$/);
  });

  it.each([
    ["another user's folder", `${HOST}/uploads/user_other/1-reel.mp4`],
    ["a folder that only begins like this user's", `${HOST}/uploads/${USER}2/1-reel.mp4`],
    ["a host that makes no frames", "https://cdn.shopify.com/videos/reel.mp4"],
  ])("is refused without a request when it is in %s", async (_where, url) => {
    await expect(loadBriefVisuals(url, USER)).rejects.toBeInstanceOf(UnreadableMediaError);
    expect(host).not.toHaveBeenCalled();
  });

  it("is sent as ten small frames, because each one is paid for", async () => {
    const frame = await picture(675, 1200).jpeg().toBuffer();
    host.mockImplementation(async () => answer(frame));
    const { blocks } = await loadBriefVisuals(`${HOST}/uploads/${USER}/1-reel.mp4`, USER);
    expect(await sizeOf(blocks[9])).toEqual({ width: 400, height: 711, format: "jpeg" });
  });

  it("stored at Cloudinary keeps the frames Cloudinary makes", async () => {
    const frame = await picture(20, 30).jpeg().toBuffer();
    host.mockImplementation(async () => answer(frame));
    expect((await loadBriefVisuals("https://res.cloudinary.com/demo/video/upload/v1/reel.mp4", USER)).blocks).toHaveLength(10);
    expect(asked()[3]).toBe("https://res.cloudinary.com/demo/video/upload/w_400,c_limit,q_auto:good,f_jpg/so_30p/v1/reel.jpg");
  });
});

describe("a photo", () => {
  it("goes as it came when it is small enough", async () => {
    const png = await picture(300, 200).png().toBuffer();
    host.mockImplementation(async () => answer(png, "image/png"));
    const { kind, blocks } = await loadBriefVisuals(`${HOST}/uploads/${USER}/1-pants.png`, USER);
    expect(kind).toBe("image");
    expect(blocks).toEqual([{ type: "image", source: { type: "base64", media_type: "image/png", data: png.toString("base64") }, cache_control: { type: "ephemeral" } }]);
  });

  it("is made no wider than 800, the way up the phone held it", async () => {
    const sideways = await picture(3000, 2000).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    host.mockImplementation(async () => answer(sideways));
    const { blocks } = await loadBriefVisuals(`${HOST}/uploads/${USER}/1-pants.jpg`, USER);
    expect(await sizeOf(blocks[0])).toEqual({ width: 800, height: 1200, format: "jpeg" });
  });

  it("is asked of its host at the width it is sent at, and as it is stored when the host cannot do that", async () => {
    const photo = await picture(300, 200).jpeg().toBuffer();
    host.mockImplementation(async () => answer(photo));
    await loadBriefVisuals("https://cdn.shopify.com/s/files/1/pants.png?v=5", USER);
    expect(asked()).toEqual(["https://cdn.shopify.com/s/files/1/pants.png?v=5&width=800&format=jpg"]);
    host.mockReset().mockImplementation(async (url: string) => (url.includes("width=") ? missing() : answer(photo)));
    expect((await loadBriefVisuals("https://cdn.shopify.com/s/files/1/pants.png?v=5", USER)).blocks).toHaveLength(1);
    expect(asked()[1]).toBe("https://cdn.shopify.com/s/files/1/pants.png?v=5");
  });

  it.each([
    ["is missing", async () => missing()],
    ["is not an image", async () => new Response("<html>", { headers: { "content-type": "text/html" } })],
    ["is damaged", async () => answer(Buffer.from("not a picture"))],
  ])("that %s is an error, never a brief without it", async (_how, reply) => {
    host.mockImplementation(reply);
    const error = await loadBriefVisuals(`${HOST}/uploads/${USER}/1-pants.jpg`, USER).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(UnreadableMediaError);
    expect((error as UnreadableMediaError).notice).toMatch(/^Product image could not be processed.*No credit was charged\.$/);
  });

  it("is not needed", async () => {
    expect(await loadBriefVisuals(null, USER)).toEqual({ kind: "none", blocks: [] });
    expect(host).not.toHaveBeenCalled();
  });
});

describe("what the final read sees", () => {
  it("is the photo the copy step gets, byte for byte, without the mark that would make it dearer", async () => {
    const photo = await picture(300, 200).jpeg().toBuffer();
    host.mockImplementation(async () => answer(photo));
    const visuals = await loadBriefVisuals(`${HOST}/uploads/${USER}/1-pants.jpg`, USER);
    const [{ source }] = visuals.blocks as unknown as Sent[];
    expect(photoToRead(visuals)).toEqual({ type: "image", source });
    expect(host).toHaveBeenCalledTimes(1);
  });

  it("is nothing without a photo, or for a video; a photo that is not there is an error, never a read without it", () => {
    expect(photoToRead({ kind: "none", blocks: [] })).toBeNull();
    expect(photoToRead({ kind: "video", blocks: [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: "eA==" } }] })).toBeNull();
    expect(() => photoToRead({ kind: "image", blocks: [] })).toThrow(UnreadableMediaError);
  });
});

it("a video is known by its address", () => {
  for (const url of [VIDEO, `${HOST}/a.MOV`, `${HOST}/a.webm?x=1`, "https://res.cloudinary.com/demo/video/upload/v1/reel"]) expect(isVideoUrl(url)).toBe(true);
  for (const url of ["", `${HOST}/a.jpg`, videoFramePath(VIDEO, 0), `${HOST}/a.mp4.png`]) expect(isVideoUrl(url)).toBe(false);
});
