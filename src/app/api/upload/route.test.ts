// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

// Where an upload may go. Signing is local (no request leaves the process); only sign-in and the rate limit are stubbed.
vi.hoisted(() => Object.assign(process.env, {
  CLOUDFLARE_ACCOUNT_ID: "account", R2_ACCESS_KEY_ID: "id", R2_SECRET_ACCESS_KEY: "secret", R2_BUCKET_NAME: "bucket", R2_PUBLIC_URL: "https://media.example.com",
}));
const guards = vi.hoisted(() => ({ user: vi.fn(), limit: vi.fn() }));
vi.mock("@/lib/api/require-user", () => ({ requireUser: guards.user }));
vi.mock("@/lib/api/rate-limit", () => ({ enforceRateLimit: guards.limit }));

import { isVideoUrl, videoFramePath } from "@/lib/campaigns/video-frames";
import { POST } from "./route";

async function upload(filename: string, contentType: string) {
  const response = await POST(new Request("http://test.invalid/api/upload", { method: "POST", body: JSON.stringify({ filename, contentType }) }));
  return { status: response.status, body: await response.json() as { presignedUrl: string; objectKey: string; publicUrl: string; frameUploadUrls: string[] } };
}
/** The key a signed address lets the browser write, without the bucket. */
const keyOf = (signed: string) => decodeURIComponent(new URL(signed).pathname).replace(/^\/(bucket\/)?/, "");

beforeEach(() => {
  guards.user.mockReset().mockResolvedValue({ ok: true, userId: "user_test" });
  guards.limit.mockReset().mockResolvedValue({ ok: true });
});

describe("an upload", () => {
  it("of a video gets a place for the video and for each of its ten frames beside it, all in the user's own folder", async () => {
    const { status, body } = await upload("reel one.mp4", "video/mp4");
    expect(status).toBe(200);
    expect(body.objectKey).toMatch(/^uploads\/user_test\/\d+-reel_one\.mp4$/);
    expect(body.publicUrl).toBe(`https://media.example.com/${body.objectKey}`);
    expect(keyOf(body.presignedUrl)).toBe(body.objectKey);
    expect(body.frameUploadUrls.map(keyOf)).toEqual(Array.from({ length: 10 }, (_, index) => videoFramePath(body.objectKey, index)));
    expect(body.frameUploadUrls.map((url) => new URL(url).searchParams.get("X-Amz-Expires"))).toEqual(Array(10).fill("300"));
  });

  it("of a photo gets one place, and no frames", async () => {
    const { body } = await upload("pants.jpg", "image/jpeg");
    expect(body.objectKey).toMatch(/^uploads\/user_test\/\d+-pants\.jpg$/);
    expect(body.frameUploadUrls).toEqual([]);
  });

  it.each([["reel", "video/mp4", /-reel\.mp4$/], ["IMG_1.MOV", "video/quicktime", /-IMG_1\.MOV$/], ["clip.m4v", "video/mp4", /-clip\.m4v\.mp4$/]])(
    "of the video %s has an address a brief knows as a video's", async (filename, type, expected) => {
      const { body } = await upload(filename, type);
      expect(body.objectKey).toMatch(expected);
      expect(isVideoUrl(body.publicUrl)).toBe(true);
    });

  it("needs a signed-in user, and a kind of file that is supported", async () => {
    expect((await upload("a.exe", "application/octet-stream")).status).toBe(400);
    guards.user.mockResolvedValue({ ok: false, response: Response.json({ error: "Unauthorized" }, { status: 401 }) });
    expect((await upload("a.mp4", "video/mp4")).status).toBe(401);
  });
});
