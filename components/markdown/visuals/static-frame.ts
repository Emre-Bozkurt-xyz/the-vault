import { createHeightFollower } from "@/components/markdown/visuals/frame-height";
import { fillStaticFrame, setStaticFrameTheme, type ParsedVisual } from "@/components/markdown/visuals/static-visual";
import { onThemeChange, visualTheme } from "@/components/markdown/visuals/visual-theme";
import { svgSize, type VisualKind } from "@/lib/visuals/fence";

/** Heights drawn in this tab, so a block scrolled back into view doesn't jump. */
const drawnHeights = new Map<string, { width: number; height: number }>();

function rememberHeight(source: string, width: number, height: number) {
  drawnHeights.delete(source);
  drawnHeights.set(source, { width, height });
  if (drawnHeights.size > 100) drawnHeights.delete(drawnHeights.keys().next().value!);
}

/** Room for a visual before it is drawn: its last height, or an estimate. */
export function reserveFrameHeight(frame: HTMLIFrameElement, kind: VisualKind, source: string) {
  if (frame.dataset.measured) return;
  const width = frame.clientWidth;
  const drawn = drawnHeights.get(source);
  const size = kind === "svg" ? svgSize(source) : null;
  if (drawn && Math.abs(drawn.width - width) < 2) frame.style.height = `${drawn.height}px`;
  else if (size) frame.style.height = `${Math.ceil(Math.min(size.width ?? width, width) / size.ratio)}px`;
}

/**
 * Draws a visual in its loaded frame and keeps the frame as tall as it, and in
 * the page's theme, until the returned function is called. Everything here runs
 * in this page; nothing runs in the frame.
 */
export function drawInFrame(
  frame: HTMLIFrameElement,
  visual: Extract<ParsedVisual, { status: "ready" }>,
  source: string,
): (() => void) | undefined {
  const inner = frame.contentDocument;
  // Only ever the document with the blocking policy, not the blank one before it.
  if (!inner?.body || inner.URL !== "about:srcdoc") return undefined;

  const theme = () => visualTheme(frame.parentElement ?? frame);
  fillStaticFrame(inner, visual, theme());

  const root = inner.documentElement;
  const follow = createHeightFollower();
  const measure = () => {
    const width = frame.clientWidth;
    const current = frame.clientHeight;
    const scrollbar = Math.max(0, current - root.clientHeight);
    const next = follow({ width, current, content: Math.ceil(root.getBoundingClientRect().height) + scrollbar });
    if (!next) return;
    root.style.overflowY = next.scrolls ? "auto" : "";
    frame.style.height = `${next.height}px`;
    frame.dataset.measured = "true";
    rememberHeight(source, width, next.height);
  };

  const observer = new ResizeObserver(measure);
  for (const element of [root, inner.body, frame]) observer.observe(element);
  measure();
  const stopTheme = onThemeChange(() => setStaticFrameTheme(inner, theme()));

  return () => {
    observer.disconnect();
    stopTheme();
  };
}
