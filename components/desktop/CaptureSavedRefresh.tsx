"use client";

import { useEffect } from "react";

import { onCaptureSaved } from "@/lib/desktop/capture";
import { dispatchTasksChanged } from "@/lib/workspace-toast";

/**
 * The quick-capture popup saves in its own window; this tells the main window
 * to refetch every open task surface (the same signal the in-app quick-add
 * dialog raises after a capture). Mounted once by the workspace shell.
 */
export function CaptureSavedRefresh() {
  useEffect(() => onCaptureSaved(() => dispatchTasksChanged()), []);
  return null;
}
