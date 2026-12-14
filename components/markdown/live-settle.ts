import { Annotation } from "@codemirror/state";

/**
 * On an edit that finishes links (an accepted `[[` completion, a URL pasted
 * over words, the link panel): show the links it touched rendered, with no
 * source left showing from the typing that led up to it (2026-12-08).
 *
 * Its own module so small editor helpers (paste-link, link-panel) can tag a
 * transaction without importing live-blocks and the whole rendering graph
 * behind it; live-blocks reads it and re-exports it.
 */
export const settleLiveObjects = Annotation.define<true>();
