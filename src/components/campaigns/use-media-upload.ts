import { useCallback, useRef, useState } from "react";
import type { ChangeEvent, RefObject } from "react";
import type { MediaValidationResult } from "@/lib/meta-specs";
import { captureVideoFrames, extractMediaDimensions, isVideoMedia } from "@/lib/campaigns/media";

export interface UseMediaUploadResult {
  fileInputRef: RefObject<HTMLInputElement | null>;
  mediaFile: File | null;
  mediaPreviewUrl: string;
  mediaCloudUrl: string;
  mediaValidation: MediaValidationResult | null;
  isUploading: boolean;
  uploadError: string;
  isVideo: boolean;
  handleMediaSelect: (e: ChangeEvent<HTMLInputElement>) => Promise<void>;
  applyDraftImage: (imageUrl: string) => void;
  resetMedia: () => void;
}

const UNREADABLE_VIDEO =
  "Your browser could not read this video, so a brief cannot be based on it. Save it as an MP4 (H.264) and upload it again, or use a photo.";

/** Stores one file in the place the server prepared for it. */
async function store(url: string, contentType: string, body: Blob): Promise<void> {
  const response = await fetch(url, { method: "PUT", headers: { "Content-Type": contentType }, body });
  if (!response.ok) throw new Error("Failed to upload file. Please try again.");
}

/**
 * Owns ad-creative state and the upload pipeline (a video's still frames →
 * presign → PUT → dimension read → Meta spec validation), plus the derived
 * `isVideo` flag. A brief looks at a video through those frames, so a video is
 * ready only when they are stored too.
 *
 * The flow/draft layer drives media state only through the semantic
 * `applyDraftImage` / `resetMedia` methods — never raw setters — so it can
 * never be left half-updated from outside. Both methods (and the change
 * handler) are stable, so callers may safely list them in effect deps.
 */
export function useMediaUpload(): UseMediaUploadResult {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaPreviewUrl, setMediaPreviewUrl] = useState<string>("");
  const [mediaCloudUrl, setMediaCloudUrl] = useState<string>("");
  const [mediaValidation, setMediaValidation] =
    useState<MediaValidationResult | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");

  const isVideo = isVideoMedia(mediaFile, mediaCloudUrl);

  const handleMediaSelect = useCallback(
    async (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;

      setMediaFile(file);
      setMediaCloudUrl("");
      setUploadError("");
      setMediaValidation(null);

      const localUrl = URL.createObjectURL(file);
      setMediaPreviewUrl(localUrl);

      const isVideoFile = file.type.startsWith("video/");
      // Nothing is left behind that a brief could use without the merchant seeing it.
      const fail = (message: string) => {
        setUploadError(message);
        setMediaFile(null);
        setMediaPreviewUrl("");
        setMediaCloudUrl("");
      };

      setIsUploading(true);
      try {
        const frames = isVideoFile ? await captureVideoFrames(file).catch(() => null) : [];
        if (!frames) {
          fail(UNREADABLE_VIDEO);
          return;
        }

        const res = await fetch("/api/upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filename: file.name, contentType: file.type }),
        });

        if (!res.ok) {
          const err = await res.json();
          fail(err.error || "Failed to get upload URL. Please try again.");
          return;
        }

        const { presignedUrl, publicUrl, frameUploadUrls = [] } = (await res.json()) as {
          presignedUrl: string; publicUrl: string; frameUploadUrls?: string[];
        };
        if (frameUploadUrls.length !== frames.length) throw new Error("Failed to upload file. Please try again.");

        await Promise.all([
          store(presignedUrl, file.type, file),
          ...frames.map((frame, index) => store(frameUploadUrls[index], "image/jpeg", frame)),
        ]);

        setMediaCloudUrl(publicUrl);

        const dimensions = await extractMediaDimensions(file, isVideoFile);
        const { validateMetaAdMedia } = await import("@/lib/meta-specs");
        const validation = validateMetaAdMedia({
          width: dimensions.width,
          height: dimensions.height,
          duration: dimensions.duration,
          format: file.type.split("/")[1],
          resourceType: isVideoFile ? "video" : "image",
        });
        setMediaValidation(validation);
      } catch (err) {
        fail(
          err instanceof Error
            ? err.message
            : "Upload failed. Please try again.",
        );
      } finally {
        setIsUploading(false);
      }
    },
    [],
  );

  const applyDraftImage = useCallback((imageUrl: string) => {
    setMediaPreviewUrl(imageUrl);
    setMediaCloudUrl(imageUrl);
  }, []);

  const resetMedia = useCallback(() => {
    setMediaPreviewUrl("");
    setMediaCloudUrl("");
    setMediaFile(null);
    setMediaValidation(null);
  }, []);

  return {
    fileInputRef,
    mediaFile,
    mediaPreviewUrl,
    mediaCloudUrl,
    mediaValidation,
    isUploading,
    uploadError,
    isVideo,
    handleMediaSelect,
    applyDraftImage,
    resetMedia,
  };
}
