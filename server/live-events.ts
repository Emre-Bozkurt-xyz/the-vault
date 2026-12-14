import "server-only";

import { sql, type SQL } from "drizzle-orm";

import { client, db } from "@/db";
import { resolveLiveAudience } from "@/server/live-audience";
import {
  LIVE_EVENTS_CHANNEL,
  encodeLiveEventPayloads,
  parseLiveEventPayload,
  type LiveEventInput,
  type LiveNotice,
} from "@/lib/live/wire";

export type { LiveEventInput, LiveNotice, LiveTopic } from "@/lib/live/wire";

/**
 * The live-update bus (docs/29_LIVE_UPDATES_PLAN.md). Writers call
 * {@link publishLiveEvent}; Postgres carries the notice on one channel to every
 * web process, whose single LISTEN connection works out who should hear it and
 * hands it to their open `/api/events` streams.
 *
 * Notices carry ids, never data: a browser refetches through the ordinary
 * permission-checked endpoints, so the bus cannot leak anything.
 */

type Listener = (notice: LiveNotice) => void;

type Bus = {
  listeners: Map<string, Set<Listener>>;
  /** The LISTEN request, started on first subscribe; postgres.js reconnects it. */
  listening: Promise<unknown> | null;
};

// On globalThis so dev-mode module reloads reuse one LISTEN connection.
const globalBus = globalThis as typeof globalThis & { __vaultLiveEvents?: Bus };
const bus: Bus = (globalBus.__vaultLiveEvents ??= { listeners: new Map(), listening: null });

function deliver(userId: string, notice: LiveNotice) {
  for (const listener of bus.listeners.get(userId) ?? []) {
    try {
      listener(notice);
    } catch (error) {
      console.error("[live-events] listener failed", error);
    }
  }
}

async function dispatch(raw: string) {
  const payload = parseLiveEventPayload(raw);
  if (!payload || bus.listeners.size === 0) return;

  const connected = [...bus.listeners.keys()];
  const recipients = new Set<string>();

  if (payload.all) {
    for (const userId of connected) recipients.add(userId);
  } else {
    for (const userId of payload.u ?? []) {
      if (bus.listeners.has(userId)) recipients.add(userId);
    }
    if (payload.i?.length) {
      try {
        for (const userId of await resolveLiveAudience(payload.t, payload.i, connected)) {
          recipients.add(userId);
        }
      } catch (error) {
        console.error("[live-events] could not resolve an audience", error);
      }
    }
  }

  const notice: LiveNotice = { topic: payload.t, ids: payload.i ?? null };
  for (const userId of recipients) deliver(userId, notice);
}

/** Starts this process's LISTEN if nothing has yet; a failed attempt is retried by the next call. */
function startListening(): Promise<unknown> {
  return (bus.listening ??= client
    .listen(LIVE_EVENTS_CHANNEL, (raw) => void dispatch(raw))
    .catch((error: unknown) => {
      console.error("[live-events] could not LISTEN", error);
      bus.listening = null;
    }));
}

/** How long a stream waits for the LISTEN before it opens anyway. */
const LISTEN_WAIT_MS = 3000;

/**
 * Resolves once this process is LISTENing, so a stream opened after it misses
 * no notice (only the first stream after a start ever waits). Never rejects
 * and never waits long: a LISTEN that fails or stalls leaves the stream to
 * open as it always did, and the next subscriber tries again.
 */
export async function liveEventsListening(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    startListening(),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, LISTEN_WAIT_MS);
    }),
  ]);
  clearTimeout(timer);
}

/**
 * Calls `listener` for every live notice meant for `userId`. One Postgres
 * LISTEN connection serves every subscriber in this process.
 */
export function subscribeToLiveEvents(userId: string, listener: Listener): () => void {
  void startListening();

  let set = bus.listeners.get(userId);
  if (!set) bus.listeners.set(userId, (set = new Set()));
  set.add(listener);

  return () => {
    set.delete(listener);
    if (set.size === 0) bus.listeners.delete(userId);
  };
}

/** Anything that can run a statement: `db` or a transaction. */
type Executor = { execute: (query: SQL) => Promise<unknown> };

/**
 * Announces a change. Call it after the write commits, or pass the write's
 * transaction as `executor` (Postgres delivers the notice on commit, so no
 * listener ever refetches before the data is there). Never throws: a lost
 * notice only costs staleness until the next refetch.
 *
 * When a write can take visibility away (unshare, move out of a shared folder,
 * delete), pass the users who lose it in `users`, computed before the write:
 * the audience resolver only sees the world after it.
 */
export async function publishLiveEvent(
  input: LiveEventInput,
  executor: Executor = db,
): Promise<void> {
  for (const payload of encodeLiveEventPayloads(input)) {
    try {
      await executor.execute(sql`select pg_notify(${LIVE_EVENTS_CHANNEL}, ${payload})`);
    } catch (error) {
      console.error("[live-events] could not publish", error);
    }
  }
}

/** Fire-and-forget form for code paths that must not wait on the notice. */
export function publishLiveEventSoon(input: LiveEventInput): void {
  void publishLiveEvent(input);
}
