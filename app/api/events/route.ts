import { auth } from "@/auth";
import { isUserActiveById } from "@/server/authz";
import { liveEventsListening, subscribeToLiveEvents } from "@/server/live-events";
import { formatLiveNoticeFrame } from "@/lib/live/wire";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Comment lines keep proxies (Caddy, FRP) from closing an idle stream. */
const heartbeatMs = 25_000;
/** How often an open stream re-checks that its user is still allowed in. */
const recheckMs = 5 * 60_000;

/**
 * Server-sent events for the live-update bus (docs/29_LIVE_UPDATES_PLAN.md):
 * one `live` event per notice meant for the signed-in user, `{t, i?}`. The
 * notice names a topic and ids only; the client refetches what it shows. A
 * stream whose user is signed out, banned or removed closes, and the
 * EventSource's reconnect then gets 401 and stops.
 */
export async function GET(request: Request) {
  const session = await auth();
  const userId = session?.user?.id;

  if (!userId || !(await isUserActiveById(userId))) {
    return new Response(null, { status: 401 });
  }

  // The response is the client's sign that it will hear what is published
  // from now on, so the LISTEN comes first (it never throws; see there).
  await liveEventsListening();
  if (request.signal.aborted) {
    return new Response(null, { status: 499 });
  }

  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (text: string) => {
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          cleanup();
        }
      };

      send("retry: 5000\n: connected\n\n");
      const unsubscribe = subscribeToLiveEvents(userId, (notice) => send(formatLiveNoticeFrame(notice)));
      const heartbeat = setInterval(() => send(": ping\n\n"), heartbeatMs);
      const recheck = setInterval(() => {
        void isUserActiveById(userId)
          .then((active) => {
            if (!active) cleanup();
          })
          .catch(() => undefined);
      }, recheckMs);

      cleanup = () => {
        cleanup = () => {};
        clearInterval(heartbeat);
        clearInterval(recheck);
        unsubscribe();
        try {
          controller.close();
        } catch {
          // Already closed by the client going away.
        }
      };
      if (request.signal.aborted) {
        cleanup();
        return;
      }
      request.signal.addEventListener("abort", () => cleanup(), { once: true });
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
