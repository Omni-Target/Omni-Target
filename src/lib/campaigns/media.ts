import { isVideoUrl, VIDEO_FRAME_PERCENTS } from "./video-frames";

export interface MediaDimensions {
  width: number;
  height: number;
  duration?: number;
}

/** True when the selected media (a local File or an already-uploaded URL) is a video. */
export function isVideoMedia(
  mediaFile: File | null,
  mediaCloudUrl: string,
): boolean {
  return (mediaFile?.type.startsWith("video/") ?? false) || isVideoUrl(mediaCloudUrl ?? "");
}

/**
 * Reads intrinsic dimensions (and duration, for video) from a local File using
 * an off-document <video>/<img> element. Rejects on unsupported/corrupt media,
 * or if metadata can't be read within 10s. Browser-only (uses document/Image).
 */
export function extractMediaDimensions(
  file: File,
  isVideoFile: boolean,
): Promise<MediaDimensions> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(
        new Error(
          "Media metadata extraction timed out. Please check if the file format/codec is supported.",
        ),
      );
    }, 10000);

    if (isVideoFile) {
      const video = document.createElement("video");
      video.preload = "metadata";
      video.onloadedmetadata = () => {
        clearTimeout(timeout);
        resolve({
          width: video.videoWidth,
          height: video.videoHeight,
          duration: video.duration,
        });
        URL.revokeObjectURL(video.src);
      };
      video.onerror = () => {
        clearTimeout(timeout);
        reject(
          new Error(
            "Failed to load video metadata. Unsupported codec or corrupted file.",
          ),
        );
        URL.revokeObjectURL(video.src);
      };
      video.src = URL.createObjectURL(file);
    } else {
      const img = new window.Image();
      img.onload = () => {
        clearTimeout(timeout);
        resolve({ width: img.width, height: img.height });
        URL.revokeObjectURL(img.src);
      };
      img.onerror = () => {
        clearTimeout(timeout);
        reject(
          new Error(
            "Failed to load image. Unsupported format or corrupted file.",
          ),
        );
        URL.revokeObjectURL(img.src);
      };
      img.src = URL.createObjectURL(file);
    }
  });
}

/** The longer side of a frame. A model reads a larger image no better, and it costs more. */
const FRAME_EDGE = 1200;
const FRAME_STEP_MS = 10_000;

/** Resolves on the event the step leads to; rejects when the browser cannot read the video, or takes too long. */
function afterEvent(video: HTMLVideoElement, event: "loadedmetadata" | "seeked", step: () => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const done = (end: () => void) => () => {
      clearTimeout(timer);
      video.removeEventListener(event, reached);
      video.removeEventListener("error", failed);
      end();
    };
    const reached = done(resolve);
    const failed = done(() => reject(new Error("the browser cannot read the video")));
    const timer = setTimeout(failed, FRAME_STEP_MS);
    video.addEventListener(event, reached);
    video.addEventListener("error", failed);
    step();
  });
}

/**
 * Takes the still frames a brief looks at from a local video, across its whole length and in order. Rejects when the browser
 * cannot show the video (some phones record in a format not every browser reads). Browser-only.
 */
export async function captureVideoFrames(file: File): Promise<Blob[]> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  const source = URL.createObjectURL(file);
  try {
    await afterEvent(video, "loadedmetadata", () => { video.src = source; });
    const { videoWidth, videoHeight, duration } = video;
    // A file with sound only, or with pictures the browser cannot decode, has no size.
    if (!videoWidth || !videoHeight || !Number.isFinite(duration)) throw new Error("the video has no readable pictures");
    const scale = Math.min(1, FRAME_EDGE / Math.max(videoWidth, videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(videoWidth * scale);
    canvas.height = Math.round(videoHeight * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("the browser cannot draw the video");
    const frames: Blob[] = [];
    for (const percent of VIDEO_FRAME_PERCENTS) {
      // Not quite 0: some browsers do not move, and so do not load a picture, when asked for where they already are.
      await afterEvent(video, "seeked", () => { video.currentTime = Math.max(0.001, duration * percent / 100); });
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const frame = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
      if (!frame) throw new Error("the browser cannot store the frame");
      frames.push(frame);
    }
    return frames;
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(source);
  }
}
