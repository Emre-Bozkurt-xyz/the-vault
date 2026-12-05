"use client";

import { useEffect, useRef, useSyncExternalStore, type CSSProperties } from "react";

import { imageSizeCache, type ImageSize } from "@/lib/image-size-cache";

const noSubscription = () => () => {};
const noSize = () => null;

/**
 * Read mode's `<img>` for Markdown images. An image this browser has loaded
 * before gets its natural size as `width`/`height` (or as an `aspect-ratio`
 * when the author set only one), so the browser reserves its box before the
 * bytes arrive and the page does not move under the reader when it loads.
 * The size comes from `imageSizeCache`, which Live mode shares.
 *
 * The server render has no cache; hydration starts from that and picks up the
 * cached size right after (`useSyncExternalStore`'s server snapshot), so the
 * markup never mismatches.
 */
export function MarkdownImage({
  src,
  alt,
  title,
  width,
  height,
  className,
  style,
}: {
  src: string;
  alt: string;
  title?: string;
  width?: number;
  height?: number;
  className: string;
  style?: CSSProperties;
}) {
  const ref = useRef<HTMLImageElement | null>(null);
  const known = useSyncExternalStore<ImageSize | null>(
    noSubscription,
    () => imageSizeCache.get(src),
    noSize,
  );
  const explicit = width !== undefined || height !== undefined;
  const reserved =
    known && !explicit ? { width: known.width, height: known.height } : { width, height };
  const ratioStyle =
    known && explicit && !(width !== undefined && height !== undefined)
      ? { aspectRatio: `${known.width} / ${known.height}`, ...style }
      : style;

  // A server-rendered image can finish before React attaches `onLoad`.
  useEffect(() => {
    const image = ref.current;
    if (image?.complete && image.naturalWidth > 0) {
      imageSizeCache.remember(src, image.naturalWidth, image.naturalHeight);
    }
  }, [src]);

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={ref}
      src={src}
      alt={alt}
      title={title}
      width={reserved.width}
      height={reserved.height}
      loading="lazy"
      decoding="async"
      className={className}
      style={ratioStyle}
      onLoad={(event) => {
        const image = event.currentTarget;
        imageSizeCache.remember(src, image.naturalWidth, image.naturalHeight);
      }}
    />
  );
}
