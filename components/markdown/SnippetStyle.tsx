"use client";

import { useId, useLayoutEffect, useMemo, useState } from "react";

import { createSnippetStyleRegistry, snippetStyleKey } from "@/lib/snippets/style-registry";

/**
 * The one `<style>` element that carries a document's scoped snippet CSS, with
 * per-page dedupe (plan §9 Phase 4): when several canvases on the same page
 * show the same document with the same sheet (the editor and a preview, or two
 * views overlapping mid-navigation), only the first mounted keeps its element
 * and the others render nothing. When the holder unmounts, the next one takes
 * over in the same commit, before paint.
 *
 * Every instance renders its element on the server and on the first client
 * render, so server HTML and hydration always agree; duplicates drop out in a
 * layout effect, before the browser paints them.
 */
const registry = createSnippetStyleRegistry();

export function SnippetStyle({
  scope,
  css,
  nonce,
}: {
  /** The document id the sheet is scoped to (already validated). */
  scope: string;
  /** Scoped, compiled snippet CSS (placeholder already substituted). */
  css: string;
  nonce?: string;
}) {
  const id = useId();
  const key = useMemo(() => snippetStyleKey(scope, css), [scope, css]);
  const [visible, setVisible] = useState(true);

  useLayoutEffect(() => {
    const unsubscribe = registry.subscribe(() => setVisible(registry.holds(key, id)));
    registry.join(key, id);
    return () => {
      unsubscribe();
      registry.leave(key, id);
    };
  }, [id, key]);

  if (!visible) {
    return null;
  }

  return (
    <style
      data-vault-snippets=""
      data-vault-snippet-for={scope}
      nonce={nonce}
      // Browsers hide a nonce attribute once parsed (it reads back as ""), so
      // hydration would always report a mismatch here.
      suppressHydrationWarning
      // Compiled CSS is AST-re-serialized and rejects `<`/`>`; safe to inline.
      dangerouslySetInnerHTML={{ __html: css }}
    />
  );
}
