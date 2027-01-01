"use client";

import { useSyncExternalStore } from "react";

const MEDIA =
  "image/png,image/jpeg,image/webp,image/gif,application/pdf,video/mp4,video/quicktime,video/webm,video/x-m4v,.mp4,.mov,.m4v,.webm";

const subscribe = () => () => undefined;
// iPads say they are Macs; a Mac has no touch screen.
const isAppleTouch = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);

/**
 * The library pickers' `accept`. HEIC is left off on iPhones and iPads on
 * purpose: there, Safari hands over a JPEG of the photo instead, which
 * everyone the folder is shared with can open after downloading it.
 * `anyFile` (an admin grant) offers every type.
 */
export function useUploadAccept(anyFile: boolean) {
  const appleTouch = useSyncExternalStore(subscribe, isAppleTouch, () => false);
  if (anyFile) return undefined;
  return appleTouch ? MEDIA : `${MEDIA},image/heic,image/heif,.heic,.heif`;
}
