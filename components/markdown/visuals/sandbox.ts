import { z } from "zod";

import { createHeightFollower } from "@/components/markdown/visuals/frame-height";
import { onThemeChange, visualTheme } from "@/components/markdown/visuals/visual-theme";
import type { SandboxFrameKind } from "@/lib/visuals/sandbox-frame";

/** A frame that keeps reloading itself is left alone after this many times. */
const MAX_STARTS = 5;

/**
 * Loads a frame that runs script and gives it `html` when it asks. Everything
 * it says goes to `onMessage` unread: it is untrusted input, whoever wrote the
 * frame's content.
 */
export function startSandbox(
  frame: HTMLIFrameElement,
  kind: SandboxFrameKind,
  html: () => string,
  onMessage: (data: unknown) => void,
): () => void {
  let starts = 0;
  const receive = (event: MessageEvent) => {
    if (event.source !== frame.contentWindow || !event.source) return;
    if ((event.data as { vault?: unknown } | null)?.vault === "ready") {
      starts += 1;
      // "*": an opaque origin can't be named. The frame holds no secrets.
      if (starts <= MAX_STARTS) frame.contentWindow?.postMessage({ vaultHtml: html() }, "*");
      return;
    }
    onMessage(event.data);
  };
  window.addEventListener("message", receive);
  frame.src = `/visual-frame/${kind}`;
  return () => window.removeEventListener("message", receive);
}

const authorMessage = z.union([
  z.object({ vault: z.literal("size"), content: z.number().finite().nonnegative() }),
  z.object({ vault: z.literal("error"), message: z.string() }),
]);

/** Runs beside the author's script: tells the page its height, takes the theme. */
const reporter = `(function(){
  var post=parent.postMessage.bind(parent);
  function size(){var r=document.documentElement;post({vault:"size",content:Math.ceil(r.getBoundingClientRect().height)+Math.max(0,innerHeight-r.clientHeight)},"*")}
  var observer=new ResizeObserver(size);observer.observe(document.documentElement);
  addEventListener("DOMContentLoaded",function(){if(document.body)observer.observe(document.body);size()});
  addEventListener("load",size);addEventListener("resize",size);
  addEventListener("error",function(e){if(e.message)post({vault:"error",message:String(e.message).slice(0,300)},"*")});
  addEventListener("message",function(e){
    if(e.source!==parent||!e.data)return;
    if(typeof e.data.vaultTheme==="string")document.querySelector("style[data-vault]").textContent=e.data.vaultTheme;
    if(typeof e.data.vaultScrolls==="boolean")document.documentElement.style.overflowY=e.data.vaultScrolls?"auto":"";
  });
})()`;

/**
 * Runs an author's HTML, script included, in an isolated frame that stays as
 * tall as its content and in the page's theme.
 */
export function runAuthorHtml(frame: HTMLIFrameElement, source: string, onError: (message: string) => void): () => void {
  const theme = () => visualTheme(frame.parentElement ?? frame);
  const follow = createHeightFollower();
  const tell = (message: object) => frame.contentWindow?.postMessage(message, "*");

  // The author's own `<html>`, `<head>` and `<body>` tags merge into this one.
  const html = () =>
    `<!doctype html><meta charset="utf-8"><style data-vault>${theme().replace(/<\//g, "<\\/")}</style><script>${reporter}</script>${source}`;

  const stop = startSandbox(frame, "html", html, (data) => {
    const message = authorMessage.safeParse(data);
    if (!message.success) return;
    if (message.data.vault === "error") {
      onError(message.data.message);
      return;
    }
    const next = follow({ width: frame.clientWidth, current: frame.clientHeight, content: message.data.content });
    if (!next) return;
    frame.style.height = `${next.height}px`;
    tell({ vaultScrolls: next.scrolls });
  });
  const stopTheme = onThemeChange(() => tell({ vaultTheme: theme() }));

  return () => {
    stop();
    stopTheme();
  };
}

const toolMessage = z.union([
  z.object({ vault: z.literal("tool-ready") }),
  z.object({ vault: z.literal("tool-failed"), message: z.string() }),
  z.object({ vault: z.literal("answer"), id: z.number(), ok: z.boolean(), value: z.unknown() }),
]);

/** Gives a tool's code `answer(handler)`, and reports what it throws. */
const toolRuntime = `window.answer=function(handler){
  addEventListener("message",async function(e){
    if(e.source!==parent||!e.data||typeof e.data.vaultCall!=="number")return;
    var id=e.data.vaultCall;
    try{parent.postMessage({vault:"answer",id:id,ok:true,value:await handler(e.data.input)},"*")}
    catch(error){parent.postMessage({vault:"answer",id:id,ok:false,value:String(error&&error.message||error).slice(0,2000)},"*")}
  });
  parent.postMessage({vault:"tool-ready"},"*");
};
function failed(e){parent.postMessage({vault:"tool-failed",message:String(e.message||e.reason||"").slice(0,300)},"*")}
addEventListener("error",failed);addEventListener("unhandledrejection",failed);`;

export type SandboxTool = { call: (input: unknown) => Promise<unknown> };

/**
 * A library that turns untrusted text into something, run in one hidden
 * isolated frame per page instead of in Vault's own page, so a bug in it
 * reaches nothing. `code` is the body of a module: it may import from
 * `/vendor/` and must call `answer(async (input) => result)` once ready. What a
 * call resolves to is untrusted too: check it before use.
 *
 * The frame starts with the first call. One call that takes longer than
 * `timeoutMs` ends the frame, and the next call starts a fresh one.
 */
export function createSandboxTool({ code, timeoutMs = 20_000 }: { code: string; timeoutMs?: number }): SandboxTool {
  type Call = { input: unknown; resolve: (value: unknown) => void; reject: (error: Error) => void; timer: number };
  type Session = { frame: HTMLIFrameElement; ready: boolean; calls: Map<number, Call>; stop: () => void };
  let session: Session | null = null;
  let nextId = 1;

  const end = (which: Session, reason: string) => {
    if (session === which) session = null;
    which.stop();
    which.frame.remove();
    for (const call of which.calls.values()) {
      window.clearTimeout(call.timer);
      call.reject(new Error(reason));
    }
    which.calls.clear();
  };

  const start = (): Session => {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.title = "";
    // Laid out, so text can be measured in it, but never seen or touched.
    frame.style.cssText = "position:fixed;left:-10000px;top:0;width:1200px;height:800px;border:0;visibility:hidden;pointer-events:none";
    const created: Session = { frame, ready: false, calls: new Map(), stop: () => {} };
    const html = () => `<!doctype html><meta charset="utf-8"><body><script>${toolRuntime}</script><script type="module">${code}</script>`;

    created.stop = startSandbox(frame, "tool", html, (data) => {
      const message = toolMessage.safeParse(data);
      if (!message.success) return;
      if (message.data.vault === "tool-failed") {
        // Before it is ready nothing will answer; after, one call's own error follows.
        if (!created.ready) end(created, message.data.message || "The tool could not start.");
        return;
      }
      if (message.data.vault === "tool-ready") {
        created.ready = true;
        for (const [id, call] of created.calls) frame.contentWindow?.postMessage({ vaultCall: id, input: call.input }, "*");
        return;
      }
      const call = created.calls.get(message.data.id);
      if (!call) return;
      created.calls.delete(message.data.id);
      window.clearTimeout(call.timer);
      if (message.data.ok) call.resolve(message.data.value);
      else call.reject(new Error(String(message.data.value)));
    });
    document.body.append(frame);
    return created;
  };

  return {
    call: (input) =>
      new Promise((resolve, reject) => {
        const current = (session ??= start());
        const id = nextId;
        nextId += 1;
        const timer = window.setTimeout(() => end(current, "It took too long."), timeoutMs);
        current.calls.set(id, { input, resolve, reject, timer });
        if (current.ready) current.frame.contentWindow?.postMessage({ vaultCall: id, input }, "*");
      }),
  };
}
