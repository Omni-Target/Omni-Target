import { NextResponse } from "next/server";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { z } from "zod";
import { requireUser } from "@/lib/api/require-user";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import { apiError, apiServerError } from "@/lib/api/response";
import { isVideoUrl, VIDEO_FRAME_PERCENTS, videoFramePath } from "@/lib/campaigns/video-frames";

const ALLOWED_CONTENT_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "video/mp4",
  "video/quicktime",
  "video/webm",
] as const;

const BodySchema = z.object({
  filename: z.string().min(1).max(255),
  contentType: z.enum(ALLOWED_CONTENT_TYPES),
});

const s3Client = new S3Client({
  region: "auto",
  endpoint: `https://${process.env.CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID!,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
  },
});

/** Reduce an arbitrary client filename to a safe basename (no path traversal). */
function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() || "file";
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 200);
  return cleaned.length > 0 ? cleaned : "file";
}

/** Lets the browser store one file of this kind under this key, for a short time. */
const presign = (key: string, contentType: string, expiresIn: number) =>
  getSignedUrl(s3Client, new PutObjectCommand({ Bucket: process.env.R2_BUCKET_NAME, Key: key, ContentType: contentType }), { expiresIn });

const VIDEO_EXTENSIONS: Readonly<Record<string, string>> = { "video/mp4": ".mp4", "video/quicktime": ".mov", "video/webm": ".webm" };

export async function POST(request: Request) {
  const authResult = await requireUser();
  if (!authResult.ok) return authResult.response;
  const { userId } = authResult;

  const limited = await enforceRateLimit({
    action: "upload:presign",
    identifier: userId,
    limit: 60,
    windowSeconds: 3600,
  });
  if (!limited.ok) return limited.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError("Invalid JSON body", 400);
  }

  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) {
    return apiError("Invalid filename or unsupported content type", 400);
  }
  const { filename, contentType } = parsed.data;

  // Scope uploads under the owning user and use a sanitized basename.
  const name = `uploads/${userId}/${Date.now()}-${sanitizeFilename(filename)}`;
  // A brief tells a video from a photo by its address.
  const extension = VIDEO_EXTENSIONS[contentType];
  const objectKey = extension && !isVideoUrl(name) ? `${name}${extension}` : name;

  try {
    const presignedUrl = await presign(objectKey, contentType, 60);
    const publicUrl = `${process.env.R2_PUBLIC_URL}/${objectKey}`;
    // The video's still frames, taken by the browser, go beside it: a brief can only look at images.
    const frameUploadUrls = extension
      ? await Promise.all(VIDEO_FRAME_PERCENTS.map((_, index) => presign(videoFramePath(objectKey, index), "image/jpeg", 300)))
      : [];

    return NextResponse.json({ presignedUrl, objectKey, publicUrl, frameUploadUrls });
  } catch (error) {
    return apiServerError("upload", error, "Failed to generate upload URL");
  }
}
