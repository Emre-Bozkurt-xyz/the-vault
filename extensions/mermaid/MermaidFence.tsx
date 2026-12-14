"use client";

import { useEffect, useRef, useState } from "react";

import type { FenceProps } from "@/lib/extension-api";
import { DrawnVisual, useVisualTheme, VisualSource } from "@/lib/extension-api/react";

import { drawDiagram } from "./diagram";
import { keepReadable, readableError } from "./text";

type Result = { source: string; svg: string } | { source: string; error: string };

/** A ```` ```mermaid ```` fence, drawn. While its source is edited the last drawing stays up. */
export default function MermaidFence({ ctx, source, showSource }: FenceProps) {
  const ref = useRef<HTMLDivElement>(null);
  const theme = useVisualTheme(ref);
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    if (!theme) return;
    let current = true;
    // While it is typed, draw when the typing pauses; the first drawing is at once.
    const timer = window.setTimeout(
      () =>
        drawDiagram(source, theme).then(
          (svg) => current && setResult({ source, svg }),
          (error: unknown) => current && setResult({ source, error: readableError(error) }),
        ),
      showSource ? 0 : 250,
    );
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [source, theme, showSource]);

  return (
    <div ref={ref} aria-busy={result?.source !== source}>
      {result === null ? (
        <div className="vault-md-visual vault-md-visual-room" />
      ) : "svg" in result ? (
        // In the editor a drawing can't be scrolled (clicks select it), so there
        // it always fits.
        <DrawnVisual kind="svg" source={ctx.canEdit ? result.svg : keepReadable(result.svg)} title="Diagram" showSource={false} />
      ) : (
        <VisualSource source={source} show={showSource} note={`This diagram can't be drawn. ${result.error}`} />
      )}
    </div>
  );
}
