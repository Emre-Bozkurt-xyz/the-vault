/**
 * Quick-capture popup control (docs/27_DESKTOP_APP_PLAN.md §9). The popup is a
 * second small shell window loading `/desktop/capture`; these are its three
 * commands and the two events around it. All no-ops in a normal browser.
 */

import { desktopInvoke, desktopListen } from "./bridge";

/** Sent to the popup page each time the shell shows the window. */
export const CAPTURE_SHOWN_EVENT = "capture-shown";
/** Sent to the main window after `capture_done`. */
export const CAPTURE_SAVED_EVENT = "capture-saved";

/** Dismiss the popup. */
export const hideCapture = () => desktopInvoke<void>("capture_hide");
/** A task was saved: the shell hides the popup and tells the main window. */
export const finishCapture = () => desktopInvoke<void>("capture_done");
/** Hide the popup and bring the main window forward. */
export const openMainFromCapture = () => desktopInvoke<void>("capture_open_main");

export const onCaptureShown = (handler: () => void) =>
  desktopListen<unknown>(CAPTURE_SHOWN_EVENT, () => handler());
export const onCaptureSaved = (handler: () => void) =>
  desktopListen<unknown>(CAPTURE_SAVED_EVENT, () => handler());
