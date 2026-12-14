"use client";

import { useEffect, useState, type RefObject } from "react";

import { onThemeChange, visualTheme } from "@/components/markdown/visuals/visual-theme";
import { chartColors, sharedColorNames, type SharedColorName } from "@/lib/visuals/variables";

/** The page's look where a visual stands, for a library that draws with it. */
export type VisualTheme = {
  scheme: "light" | "dark";
  /** The app's colours as `#rrggbb`, for libraries that read neither `oklch()` nor `var()`. */
  colors: Record<SharedColorName, string>;
  /** Series colours, in the order to use them. */
  chart: readonly string[];
  fontFamily: string;
  /** In pixels. */
  fontSize: number;
  /** The stylesheet `DrawnVisual` gives its frame: measure text under it to get the same sizes. */
  css: string;
};

/** The theme around `ref`'s element, kept current; null until it is on the page. */
export function useVisualTheme(ref: RefObject<HTMLElement | null>): VisualTheme | null {
  const [theme, setTheme] = useState<VisualTheme | null>(null);

  useEffect(() => {
    const read = () => {
      if (!ref.current) return;
      const next = readVisualTheme(ref.current);
      setTheme((current) => (current?.css === next.css ? current : next));
    };
    read();
    return onThemeChange(read);
  }, [ref]);

  return theme;
}

function readVisualTheme(container: HTMLElement): VisualTheme {
  const root = getComputedStyle(document.documentElement);
  const text = getComputedStyle(container);
  const scheme = document.documentElement.classList.contains("dark") ? "dark" : "light";
  return {
    scheme,
    colors: Object.fromEntries(
      sharedColorNames.map((name) => [name, toHex(root.getPropertyValue(`--${name}`), root.getPropertyValue("--background"))]),
    ) as Record<SharedColorName, string>,
    chart: chartColors[scheme],
    fontFamily: text.fontFamily,
    fontSize: Number.parseFloat(text.fontSize) || 16,
    css: visualTheme(container),
  };
}

let pixel: CanvasRenderingContext2D | null = null;

/** Any CSS colour as the browser paints it on `backdrop`: dark themes' borders are translucent. */
function toHex(color: string, backdrop: string) {
  pixel ??= Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  if (!pixel) return "#808080";
  pixel.clearRect(0, 0, 1, 1);
  for (const layer of [backdrop, color]) {
    pixel.fillStyle = "#808080"; // Kept if the next line isn't a colour.
    pixel.fillStyle = layer.trim();
    pixel.fillRect(0, 0, 1, 1);
  }
  return `#${[...pixel.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}
