"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { drawInFrame, reserveFrameHeight } from "@/components/markdown/visuals/static-frame";
import { parseVisual, STATIC_VISUAL_SANDBOX, staticFrameDocument } from "@/components/markdown/visuals/static-visual";
import { MAX_VISUAL_SOURCE_LENGTH, svgSize, type VisualKind } from "@/lib/visuals/fence";

const subscribeNever = () => () => {};

/** While its source is being typed, a visual redraws when the typing pauses. */
const REDRAW_DELAY_MS = 250;

/**
 * A ```` ```svg ```` or ```` ```html render ```` fence, drawn
 * (docs/36_RENDERED_VISUALS_PLAN.md). On the server, and for readers without
 * JavaScript, it is the source.
 */
export function VisualBlock({
  kind,
  source,
  showSource = true,
}: {
  kind: VisualKind;
  source: string;
  /** Whether to show the source when it can't be drawn. False beside an open editor. */
  showSource?: boolean;
}) {
  const interactive = useSyncExternalStore(subscribeNever, () => true, () => false);

  if (source.length > MAX_VISUAL_SOURCE_LENGTH) {
    return <VisualSource source={source} show={showSource} note="This visual is too long to draw." />;
  }
  if (!interactive) return <PendingVisual kind={kind} source={source} />;
  return <DrawnVisual kind={kind} source={source} showSource={showSource} />;
}

/**
 * Server output. The static renderer's (Den's snapshot) is final, so it must be
 * the readable source; with JavaScript, CSS hides it and keeps the visual's room.
 */
function PendingVisual({ kind, source }: { kind: VisualKind; source: string }) {
  const size = kind === "svg" ? svgSize(source) : null;
  return (
    <div className="vault-md-visual" data-visual={kind} data-visual-state="pending">
      <pre
        className="vault-md-pre"
        style={size ? { aspectRatio: String(size.ratio), maxWidth: size.width ?? undefined } : undefined}
      >
        <code className="vault-md-code">{source}</code>
      </pre>
    </div>
  );
}

function VisualSource({ source, show, note }: { source: string; show: boolean; note: string }) {
  return (
    <div className="vault-md-visual" data-visual-state="source">
      {show ? (
        <pre className="vault-md-pre">
          <code className="vault-md-code">{source}</code>
        </pre>
      ) : null}
      <p className="vault-md-visual-note">{note}</p>
    </div>
  );
}

function DrawnVisual({ kind, source: latestSource, showSource }: { kind: VisualKind; source: string; showSource: boolean }) {
  const source = useSettled(latestSource);
  const visual = useMemo(() => parseVisual(source, kind, window.location.origin), [source, kind]);

  if (visual.status === "script") {
    return (
      <VisualSource source={source} show={showSource} note="This block has a script, which Vault doesn't run yet, so its source is shown." />
    );
  }
  if (visual.status === "empty") {
    return (
      <VisualSource source={source} show={showSource} note={kind === "svg" ? "There is no <svg> element to draw." : "There is nothing to draw."} />
    );
  }

  return (
    <div className="vault-md-visual" data-visual={kind} data-visual-state="drawn">
      <StaticFrame kind={kind} source={source} visual={visual} />
      {visual.hasBlockedContent ? (
        <p className="vault-md-visual-note">Files from other places, such as linked pictures, aren&rsquo;t loaded in a visual.</p>
      ) : null}
    </div>
  );
}

/** The value, once it has stopped changing. The first one counts at once. */
function useSettled(value: string) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (value === settled) return;
    const timer = window.setTimeout(() => setSettled(value), REDRAW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [value, settled]);
  return settled;
}

function StaticFrame({
  kind,
  source,
  visual,
}: {
  kind: VisualKind;
  source: string;
  visual: Extract<ReturnType<typeof parseVisual>, { status: "ready" }>;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [near, setNear] = useState(false);
  const [loads, setLoads] = useState(0);

  useLayoutEffect(() => {
    if (frameRef.current) reserveFrameHeight(frameRef.current, kind, source);
  }, [kind, source]);

  // A page of visuals only builds the frames near the screen.
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame || near) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true);
      },
      { rootMargin: "800px 0px" },
    );
    observer.observe(frame);
    return () => observer.disconnect();
  }, [near]);

  // When the frame has loaded (again, if the browser reloads a moved frame) and
  // whenever the source changes.
  useEffect(() => {
    if (frameRef.current && loads > 0) return drawInFrame(frameRef.current, visual, source);
  }, [loads, source, visual]);

  return (
    <iframe
      ref={frameRef}
      className="vault-md-visual-frame"
      title={visual.title ?? (kind === "svg" ? "Drawing" : "Visual")}
      sandbox={STATIC_VISUAL_SANDBOX}
      srcDoc={near ? staticFrameDocument(window.location.origin) : undefined}
      onLoad={() => {
        if (near) setLoads((count) => count + 1);
      }}
    />
  );
}
