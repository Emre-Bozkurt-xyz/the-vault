"use client";

import { useEffect } from "react";

import { isDesktop } from "@/lib/desktop/detect";
import { cssColorToHex, setWindowFrameColor } from "@/lib/desktop/window";

/**
 * Keeps the desktop shell's frame colour equal to the page background. A
 * maximized window leaves a 1px strip for an auto-hidden taskbar, which the
 * shell paints in this colour (it used to show as a white line). Sent on load
 * and whenever the theme changes (`data-theme`, the `dark` class or the colour
 * scheme on `<html>`). Renders nothing; does nothing outside the desktop app.
 */
export function DesktopFrameColor() {
  useEffect(() => {
    if (!isDesktop()) return;

    let last: string | null = null;
    function send() {
      const color =
        cssColorToHex(getComputedStyle(document.body).backgroundColor) ??
        cssColorToHex(getComputedStyle(document.documentElement).backgroundColor);
      if (!color || color === last) return;
      last = color;
      void setWindowFrameColor(color);
    }

    send();
    // Again a moment later, in case the background eases between themes.
    let settle: number | undefined;
    const observer = new MutationObserver(() => {
      send();
      window.clearTimeout(settle);
      settle = window.setTimeout(send, 400);
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "style"] });
    return () => {
      observer.disconnect();
      window.clearTimeout(settle);
    };
  }, []);

  return null;
}
