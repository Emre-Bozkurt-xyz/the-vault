import "server-only";

import path from "node:path";
import { Worker } from "node:worker_threads";

import mermaidPackage from "mermaid/package.json";

/**
 * Whether a diagram an agent wrote parses (docs/36_RENDERED_VISUALS_PLAN.md
 * step 6b). Readers draw diagrams in an isolated frame; the server never
 * renders one. It only asks Mermaid's parser, in a worker thread, so a
 * pathological diagram can't stall the server: each check has a time limit,
 * after which the worker is stopped and the diagram counts as fine.
 *
 * The worker loads the browser build already copied into `public/vendor`
 * (the Docker image has it), not the npm package, which would add well over
 * 100 MB to the image. That build sets up DOMPurify on load; a stand-in
 * `window` lets it start (unsupported, so its sanitize returns its input).
 * Nothing is drawn, so that is all parsing needs.
 */

const TIME_LIMIT_MS = 5000;
/** A worker nobody asks for this long is stopped, freeing its memory. */
const IDLE_MS = 5 * 60_000;
const MAX_SOURCE = 50_000;

const WORKER = `
const { parentPort, workerData } = require("node:worker_threads");
const { pathToFileURL } = require("node:url");
const mermaid = (async () => {
  globalThis.window = { document: { nodeType: 9, createElement: () => ({}) }, Element: class {} };
  try {
    const { default: mermaid } = await import(pathToFileURL(workerData.entry).href);
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict" });
    return mermaid;
  } finally {
    delete globalThis.window;
  }
})();
parentPort.on("message", async ({ id, source }) => {
  try {
    await (await mermaid).parse(source);
    parentPort.postMessage({ id, error: null });
  } catch (error) {
    // A TypeError or ReferenceError is this stand-in environment, not the diagram.
    const environment = !error || error instanceof TypeError || error instanceof ReferenceError;
    parentPort.postMessage({ id, error: environment ? null : String(error.message || error) });
  }
});
`;

type Pending = { resolve: (error: string | null) => void; timer: NodeJS.Timeout };

let worker: Worker | null = null;
let idle: NodeJS.Timeout | null = null;
let nextId = 0;
const pending = new Map<number, Pending>();

function stop(target: Worker) {
  if (worker === target) worker = null;
  for (const [id, job] of pending) {
    clearTimeout(job.timer);
    job.resolve(null);
    pending.delete(id);
  }
  void target.terminate();
}

function start(): Worker {
  const entry = path.join(process.cwd(), "public", "vendor", "mermaid", mermaidPackage.version, "mermaid.esm.min.mjs");
  const created = new Worker(WORKER, {
    eval: true,
    workerData: { entry },
    resourceLimits: { maxOldGenerationSizeMb: 256 },
  });
  created.unref();
  created.on("message", ({ id, error }: { id: number; error: string | null }) => {
    const job = pending.get(id);
    if (!job) return;
    clearTimeout(job.timer);
    pending.delete(id);
    job.resolve(error);
  });
  // Missing build, out of memory, a crash: say nothing, start afresh next time.
  created.on("error", () => stop(created));
  created.on("exit", () => stop(created));
  return created;
}

/** Mermaid's parse error for `source`, or null when it parses or the check can't tell. */
export function mermaidParseError(source: string): Promise<string | null> {
  if (!source.trim() || source.length > MAX_SOURCE) return Promise.resolve(null);
  const current = (worker ??= start());
  if (idle) clearTimeout(idle);
  idle = setTimeout(() => {
    if (worker && pending.size === 0) stop(worker);
  }, IDLE_MS);
  idle.unref();

  return new Promise((resolve) => {
    const id = nextId++;
    const timer = setTimeout(() => stop(current), TIME_LIMIT_MS);
    pending.set(id, { resolve, timer });
    current.postMessage({ id, source });
  });
}

/** The parse error as an agent reads it: its first line, and what was expected. */
export function describeParseError(error: string): string {
  const lines = error.split("\n").map((line) => line.trim()).filter(Boolean);
  const expecting = lines.find((line) => /^Expecting\b/.test(line));
  const detail = [lines[0], expecting].filter(Boolean).join(" ");
  return `This Mermaid diagram does not parse, so readers see its source and an error instead of a drawing. ${detail.length > 400 ? `${detail.slice(0, 400)}…` : detail}`;
}
