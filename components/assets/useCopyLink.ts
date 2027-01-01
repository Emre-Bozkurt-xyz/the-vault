"use client";

import { useEffect, useRef, useState } from "react";

import { showWorkspaceToast } from "@/lib/workspace-toast";

/** Copies a link to this site, and says "Copied" for a moment after. */
export function useCopyLink() {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  /**
   * `automatic`: right after making a link, nobody clicked Copy. A browser may
   * refuse that (Safari does), and the Copy button is there, so say nothing.
   */
  async function copy(path: string, { automatic = false } = {}) {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${path}`);
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      if (!automatic) showWorkspaceToast({ message: "Could not copy the link.", tone: "error" });
    }
  }

  return { copied, copy };
}
