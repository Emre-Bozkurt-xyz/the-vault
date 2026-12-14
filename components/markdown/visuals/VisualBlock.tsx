"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { Code, Play } from "lucide-react";

import { runAuthorHtml } from "@/components/markdown/visuals/sandbox";
import { drawInFrame, reserveFrameHeight } from "@/components/markdown/visuals/static-frame";
import { parseVisual, STATIC_VISUAL_SANDBOX, staticFrameDocument } from "@/components/markdown/visuals/static-visual";
import { MAX_VISUAL_SOURCE_LENGTH, svgSize, type VisualKind } from "@/lib/visuals/fence";
import { SANDBOX_FRAME_FLAGS } from "@/lib/visuals/sandbox-frame";

const subscribeNever = () => () => {};

/** While its source is being typed, a visual redraws when the typing pauses. */
const REDRAW_DELAY_MS = 250;

/**
 * What to do with HTML that has a script: `run` it at once (the reader's own
 * document), `ask` first (anybody else's), or leave it `off` where a visual
 * can't be clicked (a hover card, a block drawn inside another in Live mode).
 */
export type VisualScripts = "run" | "ask" | "off";

/** Sources the reader chose to run in this tab, so a block drawn again doesn't ask again. */
const allowedSources = new Set<string>();

/**
 * A ```` ```svg ```` or ```` ```html render ```` fence, drawn
 * (docs/36_RENDERED_VISUALS_PLAN.md). On the server, and for readers without
 * JavaScript, it is the source.
 */
export function VisualBlock({
  kind,
  source,
  title,
  scripts = "ask",
  showSource = true,
  onEditSource,
}: {
  kind: VisualKind;
  source: string;
  /** For screen readers, when the visual names itself nowhere. */
  title?: string;
  scripts?: VisualScripts;
  /** Whether to show the source when it can't be drawn. False beside an open editor. */
  showSource?: boolean;
  /** Live mode: opens the source. A running visual keeps its clicks, so it needs a button. */
  onEditSource?: () => void;
}) {
  const interactive = useSyncExternalStore(subscribeNever, () => true, () => false);

  if (source.length > MAX_VISUAL_SOURCE_LENGTH) {
    return <VisualSource source={source} show={showSource} note="This visual is too long to draw." />;
  }
  if (!interactive) return <PendingVisual kind={kind} source={source} />;
  return (
    <DrawnVisual
      kind={kind}
      source={source}
      title={title}
      scripts={scripts}
      showSource={showSource}
      onEditSource={onEditSource}
    />
  );
}

/**
 * Server output. The static renderer's (Den's snapshot) is final, so it must be
 * the readable source; with JavaScript, CSS hides it and keeps the visual's room.
 */
export function PendingVisual({ kind, source }: { kind: string; source: string }) {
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

/** A visual that isn't drawn: why, with its source. */
export function VisualSource({ source, show, note }: { source: string; show: boolean; note: string }) {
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

function DrawnVisual({
  kind,
  source: latestSource,
  title,
  scripts,
  showSource,
  onEditSource,
}: {
  kind: VisualKind;
  source: string;
  title?: string;
  scripts: VisualScripts;
  showSource: boolean;
  onEditSource?: () => void;
}) {
  const source = useSettled(latestSource);
  const visual = useMemo(() => parseVisual(source, kind, window.location.origin), [source, kind]);

  if (visual.status === "script") {
    return <ScriptedVisual source={source} title={visual.title ?? title} scripts={scripts} onEditSource={onEditSource} />;
  }
  if (visual.status === "empty") {
    return (
      <VisualSource source={source} show={showSource} note={kind === "svg" ? "There is no <svg> element to draw." : "There is nothing to draw."} />
    );
  }

  return (
    <div className="vault-md-visual" data-visual={kind} data-visual-state="drawn">
      <StaticFrame kind={kind} source={source} visual={visual} title={title} />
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

/** Whether the element has come near the screen: a page of visuals builds only those frames. */
function useNear(ref: RefObject<HTMLElement | null>) {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || near) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true);
      },
      { rootMargin: "800px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, near]);
  return near;
}

function StaticFrame({
  kind,
  source,
  visual,
  title,
}: {
  kind: VisualKind;
  source: string;
  visual: Extract<ReturnType<typeof parseVisual>, { status: "ready" }>;
  title?: string;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const near = useNear(frameRef);
  const [loads, setLoads] = useState(0);

  useLayoutEffect(() => {
    if (frameRef.current) reserveFrameHeight(frameRef.current, kind, source);
  }, [kind, source]);

  // When the frame has loaded (again, if the browser reloads a moved frame) and
  // whenever the source changes.
  useEffect(() => {
    if (frameRef.current && loads > 0) return drawInFrame(frameRef.current, visual, source);
  }, [loads, source, visual]);

  return (
    <iframe
      ref={frameRef}
      className="vault-md-visual-frame"
      title={visual.title ?? title ?? (kind === "svg" ? "Drawing" : "Visual")}
      sandbox={STATIC_VISUAL_SANDBOX}
      srcDoc={near ? staticFrameDocument(window.location.origin) : undefined}
      onLoad={() => {
        if (near) setLoads((count) => count + 1);
      }}
    />
  );
}

/**
 * HTML with a script. It runs isolated from Vault either way
 * (`lib/visuals/sandbox-frame.ts`); asking first is for what isolation can't
 * stop, a script that hangs the page.
 */
function ScriptedVisual({
  source,
  title,
  scripts,
  onEditSource,
}: {
  source: string;
  title?: string;
  scripts: VisualScripts;
  onEditSource?: () => void;
}) {
  const [started, setStarted] = useState(false);
  const running = scripts !== "off" && (scripts === "run" || started || allowedSources.has(source));

  if (!running) {
    return (
      <div className="vault-md-visual" data-visual="html" data-visual-state="waiting">
        <div className="vault-md-visual-ask">
          {scripts === "off" ? (
            <span>This block runs a script. It isn&rsquo;t started here.</span>
          ) : (
            <>
              <span>This block runs a script. It can&rsquo;t reach your account or the rest of the page.</span>
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  allowedSources.add(source);
                  setStarted(true);
                }}
              >
                <Play aria-hidden="true" />
                Run
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="vault-md-visual" data-visual="html" data-visual-state="running">
      <ScriptFrame source={source} title={title} showErrors={Boolean(onEditSource)} />
      {onEditSource ? (
        <button
          type="button"
          className="vault-md-visual-edit"
          aria-label="Edit source"
          title="Edit source"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onEditSource}
        >
          <Code aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

function ScriptFrame({ source, title, showErrors }: { source: string; title?: string; showErrors: boolean }) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const near = useNear(frameRef);
  const [failure, setFailure] = useState<{ source: string; message: string } | null>(null);

  useEffect(() => {
    if (!frameRef.current || !near) return;
    return runAuthorHtml(frameRef.current, source, (message) => setFailure({ source, message }));
  }, [near, source]);

  return (
    <>
      <iframe ref={frameRef} className="vault-md-visual-frame" title={title ?? "Interactive visual"} sandbox={SANDBOX_FRAME_FLAGS} />
      {showErrors && failure?.source === source ? <p className="vault-md-visual-note">{failure.message}</p> : null}
    </>
  );
}
