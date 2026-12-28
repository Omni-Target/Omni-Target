import "server-only";
import sharp from "sharp";
import { fetchSafeImage } from "@/lib/safe-image-fetch";
import type { ModelContentBlockParam } from "@/platform/ai/gateway";
import { timed } from "@/platform/spans";
import { isVideoUrl, VIDEO_FRAME_PERCENTS, videoFramePath } from "./video-frames";

/**
 * What the copy step sees of the merchant's photo or video. All of it, or an error: a brief is never written as if a photo
 * or a video had been looked at when it was not.
 */
export interface BriefVisuals {
  kind: "none" | "image" | "video";
  /** In the video's own order. The last one ends the cached part of the prompt: a voice variation sends the same images. */
  blocks: ModelContentBlockParam[];
}

/**
 * The photo for the final read: the very one the copy step gets. It is read once, so it goes without the cache mark, which
 * would only make it dearer. Null without a photo; a video's frames are not sent to the reader. A photo that should be there and
 * is not ends the brief: the ad is never read as if it had been seen.
 */
export function photoToRead({ kind, blocks: [block] }: BriefVisuals): ModelContentBlockParam | null {
  if (kind !== "image") return null;
  if (block?.type !== "image") throw new UnreadableMediaError("image", new Error("no photo to read the ad beside"));
  return { type: "image", source: block.source };
}

/** The photo or the video cannot be read, so no brief is written from it. */
export class UnreadableMediaError extends Error {
  constructor(readonly kind: "image" | "video", cause: unknown) {
    super(`the ${kind} could not be read`, { cause });
    this.name = "UnreadableMediaError";
  }
  /** For the merchant. */
  get notice(): string {
    return this.kind === "video"
      ? "Your video could not be read, so no brief was written. Upload the video again, or use a photo instead. No credit was charged."
      : "Product image could not be processed. Try a different image or generate without one. No credit was charged.";
  }
}

type ImageType = "image/jpeg" | "image/png" | "image/gif" | "image/webp";
const SUPPORTED: readonly string[] = ["image/jpeg", "image/png", "image/gif", "image/webp"];
/** The width a photo, and each of a video's ten frames, is sent at unless it is smaller. They only set the mood, and a larger one costs more. */
const SENT_WIDTH = Object.freeze({ image: 800, video: 400 });
/** Leaves headroom under the API's 5 MB for one image. */
const MAX_BASE64_BYTES = 4_500_000;
const base64Size = (bytes: Uint8Array) => Math.ceil(bytes.byteLength / 3) * 4;

export async function loadBriefVisuals(url: string | null, userId: string): Promise<BriefVisuals> {
  if (!url) return { kind: "none", blocks: [] };
  const kind = isVideoUrl(url) ? "video" : "image";
  try {
    const images = kind === "video"
      ? await Promise.all(frameUrls(url, userId).map((frame) => timed("media", "frame", () => fetchImage(frame, SENT_WIDTH.video).catch(() => fetchImage(frame, SENT_WIDTH.video)))))
      : [await timed("media", "photo", () => fetchImage(url, SENT_WIDTH.image))];
    const last = images.length - 1;
    return {
      kind,
      blocks: images.map(({ type, data }, index) => ({
        type: "image", source: { type: "base64", media_type: type, data }, ...(index === last ? { cache_control: { type: "ephemeral" } } : {}),
      })),
    };
  } catch (error) {
    throw new UnreadableMediaError(kind, error);
  }
}

/** Where a video's frames are: beside a video this user uploaded, or made by Cloudinary for one that is stored there. */
function frameUrls(video: string, userId: string): string[] {
  if (process.env.R2_PUBLIC_URL && video.startsWith(`${process.env.R2_PUBLIC_URL}/uploads/${userId}/`)) {
    return VIDEO_FRAME_PERCENTS.map((_, index) => videoFramePath(video, index));
  }
  const at = video.indexOf("/upload/");
  if (!video.includes("res.cloudinary.com") || at === -1) throw new Error("no frames can be made for a video from this host");
  const [base, rest] = [video.slice(0, at + "/upload/".length), video.slice(at + "/upload/".length)];
  return VIDEO_FRAME_PERCENTS.map((percent) => `${base}so_${percent}p/${rest.replace(/\.(mp4|mov|webm|avi)$/i, ".jpg")}`);
}

/** The same image, at the width it is sent at, where its host can make it. */
function atSendingWidth(url: string, width: number): string {
  if (url.includes("cdn.shopify.com")) {
    const sized = new URL(url);
    sized.searchParams.set("width", String(width));
    sized.searchParams.set("format", "jpg");
    return sized.toString();
  }
  // Placed before any other transformation in the address, which it does not change.
  if (url.includes("res.cloudinary.com")) return url.replace("/upload/", `/upload/w_${width},c_limit,q_auto:good,f_jpg/`);
  return url;
}

async function fetchImage(url: string, width: number): Promise<{ type: ImageType; data: string }> {
  const sized = atSendingWidth(url, width);
  // A host that cannot make the smaller one may still have the original.
  const response = await fetchSafeImage(sized).catch((error: unknown) => {
    if (sized === url) throw error;
    return fetchSafeImage(url);
  });
  const declared = (response.headers.get("content-type") ?? "image/jpeg").split(";")[0].trim().toLowerCase();
  return prepare(new Uint8Array(await response.arrayBuffer()), declared === "image/jpg" ? "image/jpeg" : declared, width);
}

/** An image the API takes, no wider than it needs to be. One that already is goes as it came. */
async function prepare(bytes: Uint8Array, type: string, most: number): Promise<{ type: ImageType; data: string }> {
  const supported = SUPPORTED.includes(type);
  const { width = 0 } = await sharp(bytes).metadata();
  // A phone's photo says which way up it is beside the image, and that is lost when it is made again.
  const resized = (to: number) => sharp(bytes).rotate().resize({ width: to, withoutEnlargement: true });
  let sent = { type: supported ? type : "image/jpeg", bytes };
  if (!supported) sent.bytes = await resized(most).jpeg({ quality: 80, mozjpeg: true }).toBuffer();
  else if (width > most) sent.bytes = await resized(most).toBuffer();
  for (const quality of [80, 60, 40]) {
    if (base64Size(sent.bytes) <= MAX_BASE64_BYTES) break;
    sent = { type: "image/jpeg", bytes: await resized(most).jpeg({ quality, mozjpeg: true }).toBuffer() };
  }
  return { type: sent.type as ImageType, data: Buffer.from(sent.bytes).toString("base64") };
}
