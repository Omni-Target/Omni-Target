/**
 * The still frames that stand for an uploaded video. The model reads images, not video, so the browser takes them when the
 * merchant uploads the video, and stores them beside it. The brief finds them from the video's own address. No media service
 * is involved. Shared by the browser, the upload route and the brief route, so all three mean the same files.
 */

/** Where in the video each frame is taken, in percent of its length: the whole video, in order. */
export const VIDEO_FRAME_PERCENTS = Object.freeze([0, 10, 20, 30, 40, 50, 60, 70, 80, 90]);

/** The address or the storage key of one frame, from the video's. */
export const videoFramePath = (video: string, index: number) => `${video}.frames/${index}.jpg`;

/** Whether an address is a video's: Cloudinary names the kind in the path, every other host in the file's name. */
export const isVideoUrl = (url: string) => url.includes("/video/upload/") || /\.(mp4|mov|webm)(\?|$)/i.test(url);
