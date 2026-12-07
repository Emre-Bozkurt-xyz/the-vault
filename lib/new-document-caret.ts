/**
 * Hands a template's `{{cursor}}` position from the New document dialog to
 * the editor that opens the new document (docs/31_FOLDER_TEMPLATES_PLAN.md
 * §3). One-shot and in memory: the dialog navigates on the client, so this
 * module's state survives into the document page; a reload loses it, and the
 * caret is simply not placed. Never in the URL, where it would fire again
 * whenever the tab reopened (the same reasoning as `editor-jump-events.ts`).
 */

export type NewDocumentCaret = {
  /** Caret position in the editor's text (`editorPosition`). */
  offset: number;
  /** The editor text's length when the document was made; a different length means it changed since. */
  length: number;
};

/** Long enough for a cold document route plus a collaboration sync. */
const retainWindowMs = 15_000;

let pending: (NewDocumentCaret & { documentId: string; expiresAt: number }) | null = null;

export function handOffNewDocumentCaret(documentId: string, caret: NewDocumentCaret) {
  pending = { ...caret, documentId, expiresAt: Date.now() + retainWindowMs };
}

/** Claims the caret handed off for `documentId` once, then forgets it. */
export function claimNewDocumentCaret(documentId: string): NewDocumentCaret | null {
  if (!pending || pending.documentId !== documentId) return null;
  const { offset, length, expiresAt } = pending;
  pending = null;
  return expiresAt < Date.now() ? null : { offset, length };
}
