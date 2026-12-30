import { useSyncExternalStore } from "react";

const PHONE = "(max-width: 47.99rem)";
const follow = (changed: () => void) => { const media = window.matchMedia(PHONE); media.addEventListener("change", changed); return () => media.removeEventListener("change", changed); };

/** Whether the screen is as narrow as a phone's, for what is built differently there and not only drawn differently. */
export const useOnPhone = () => useSyncExternalStore(follow, () => window.matchMedia(PHONE).matches, () => false);
