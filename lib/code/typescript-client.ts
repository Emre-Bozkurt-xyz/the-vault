import type { BlockLanguage, TypedMember } from "./typescript-completions";
import type { TypedMembersAnswer, TypedMembersRequest } from "./typescript.worker";

/**
 * Asks TypeScript, in a worker, what can follow a dot in a JavaScript or
 * TypeScript block (docs/37_CODE_COMPLETION_PLAN.md step 6). It costs about
 * 0.8 MB to download and 50 MB of memory, so the worker starts with the first
 * such question and ends after two idle minutes.
 */
const IDLE_MS = 120_000;
/** The first answer waits for the download; after this, the plain lists do. */
const PATIENCE_MS = 8_000;

type Session = { worker: Worker; waiting: Map<number, (members: TypedMember[] | null) => void>; idle: number };

let session: Session | null = null;
let nextId = 1;
/** Set when the worker can't start here, so typing doesn't retry it on every dot. */
let unavailable = false;

/** Not on phones, and not for someone who asked to save data. */
export function typedMembersAvailable() {
  if (unavailable || typeof Worker === "undefined" || !window.matchMedia("(pointer: fine)").matches) return false;
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
  return !connection?.saveData;
}

function end(reason: "idle" | "failed") {
  if (!session) return;
  const { worker, waiting, idle } = session;
  session = null;
  window.clearTimeout(idle);
  worker.terminate();
  if (reason === "failed") unavailable = true;
  for (const answer of waiting.values()) answer(null);
}

function start(): Session {
  const worker = new Worker(new URL("./typescript.worker.ts", import.meta.url), { type: "module" });
  const created: Session = { worker, waiting: new Map(), idle: 0 };
  worker.onmessage = (event: MessageEvent<TypedMembersAnswer>) => {
    const answer = created.waiting.get(event.data.id);
    created.waiting.delete(event.data.id);
    answer?.(event.data.members);
  };
  worker.onerror = () => end("failed");
  return created;
}

/** The members at `offset` in a block's text, or null when TypeScript can't say. */
export function typedMembersAt(text: string, offset: number, language: BlockLanguage): Promise<TypedMember[] | null> {
  if (!typedMembersAvailable()) return Promise.resolve(null);
  const current = (session ??= start());
  window.clearTimeout(current.idle);
  current.idle = window.setTimeout(() => end("idle"), IDLE_MS);
  const id = nextId;
  nextId += 1;

  return new Promise((resolve) => {
    const patience = window.setTimeout(() => {
      current.waiting.delete(id);
      resolve(null);
    }, PATIENCE_MS);
    current.waiting.set(id, (members) => {
      window.clearTimeout(patience);
      resolve(members);
    });
    current.worker.postMessage({ id, text, offset, language } satisfies TypedMembersRequest);
  });
}
