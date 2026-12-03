import type { CSSProperties, ReactNode } from "react";

import { SnippetStyle } from "@/components/markdown/SnippetStyle";
import { cn } from "@/lib/utils";
import {
  applySnippetScope,
  isValidSnippetScope,
  snippetScopeAttribute,
  type SnippetScopeElement,
} from "@/lib/snippets/scope";

type DocumentCanvasProps = {
  /** The document whose body this canvas wraps. Used as the snippet scope. */
  documentId?: string;
  /**
   * Compiled, sanitized snippet CSS (with the scope placeholder). When present
   * and `documentId` is valid, it is scoped to this document and injected as a
   * single nonce'd <style>, and the containment scope attribute is applied.
   */
  snippetCss?: string | null;
  /** CSP nonce for the injected <style> element (from middleware). */
  nonce?: string;
  /**
   * The scope attribute (and containment) belongs on a descendant, not on this
   * wrapper: `"cm-content"` for the Live editor, which puts it on CodeMirror's
   * `.cm-content` through `EditorView.contentAttributes`, so snippets reach
   * the document body and never the editor chrome around it (gutters,
   * tooltips, autocomplete, the block handle, search panel), all of which live
   * inside this wrapper. The wrapper then only injects the stylesheet, scoped
   * to that element (`applySnippetScope`).
   */
  scopeElement?: SnippetScopeElement;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
};

/**
 * Shared wrapper for rendered document bodies across every read surface
 * (workspace doc view, /public, /workspace/public, /share). It is the single
 * anchor point for CSS snippet application: it applies the scope attribute and
 * injects the scoped stylesheet, and its CSS establishes containment so snippet
 * styling can never paint or position outside the document body.
 *
 * With no snippet CSS it is a transparent wrapper (no containment cost). The
 * stylesheet goes through `SnippetStyle`, which keeps one element per document
 * and sheet on the page however many canvases show it.
 */
export function DocumentCanvas({
  documentId,
  snippetCss,
  nonce,
  scopeElement,
  className,
  style,
  children,
}: DocumentCanvasProps) {
  const scopeActive =
    Boolean(snippetCss) &&
    typeof documentId === "string" &&
    isValidSnippetScope(documentId);

  const scopedCss =
    scopeActive && snippetCss
      ? applySnippetScope(snippetCss, documentId as string, { element: scopeElement })
      : null;

  return (
    <div
      className={cn("vault-document-canvas", className)}
      {...(scopeActive && !scopeElement
        ? { [snippetScopeAttribute]: documentId as string }
        : {})}
      style={style}
    >
      {scopedCss ? (
        <SnippetStyle scope={documentId as string} css={scopedCss} nonce={nonce} />
      ) : null}
      {children}
    </div>
  );
}
