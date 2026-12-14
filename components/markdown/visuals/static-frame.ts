import { fillStaticFrame, setStaticFrameTheme, type ParsedVisual } from "@/components/markdown/visuals/static-visual";
import { onThemeChange, visualTheme } from "@/components/markdown/visuals/visual-theme";
import { svgSize, type VisualKind } from "@/lib/visuals/fence";

/** Taller visuals scroll inside their frame. */
const MAX_HEIGHT = 6000;
/**
 * A visual sized by its own frame (`100vh` plus a margin) grows by the same
 * amount each time the frame does, forever. After this many equal steps it
 * goes back to the height it started from, and scrolls.
 */
const MAX_EQUAL_STEPS = 3;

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
  let measuredWidth = 0;
  let growth = { step: 0, count: 0, from: 0 };
  let chasing = false;
  const measure = () => {
    const width = frame.clientWidth;
    if (width === 0) return; // In a hidden tab or panel.
    if (width !== measuredWidth) {
      measuredWidth = width;
      growth = { step: 0, count: 0, from: 0 };
      chasing = false;
    }
    if (chasing) return;

    const current = frame.clientHeight;
    const scrollbar = Math.max(0, current - root.clientHeight);
    const content = Math.ceil(root.getBoundingClientRect().height) + scrollbar;
    const step = content - current;
    if (step > 0 && current < MAX_HEIGHT) growth = step === growth.step ? { ...growth, count: growth.count + 1 } : { step, count: 1, from: current };
    chasing = growth.count >= MAX_EQUAL_STEPS;

    const height = chasing ? growth.from : Math.min(MAX_HEIGHT, content);
    root.style.overflowY = content > height ? "auto" : "";
    frame.style.height = `${height}px`;
    frame.dataset.measured = "true";
    rememberHeight(source, width, height);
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
