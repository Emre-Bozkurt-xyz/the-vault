import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";

import { db } from "@/db";

export const runtime = "nodejs";

/**
 * The desktop app's splash page (its bundled `index.html`) asks this before
 * handing the window to the site. It needs to read the status, not just see
 * that something answered: during an outage Cloudflare answers with its own
 * 502 page, which must count as "can't be reached". So the splash's origins
 * may read this response. It carries nothing private.
 */
const DESKTOP_SPLASH_ORIGINS = new Set(["http://tauri.localhost", "tauri://localhost"]);

function withDesktopCors(request: Request, response: NextResponse) {
  const origin = request.headers.get("origin");
  if (origin && DESKTOP_SPLASH_ORIGINS.has(origin)) {
    response.headers.set("Access-Control-Allow-Origin", origin);
  }
  response.headers.set("Vary", "Origin");
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function GET(request: Request) {
  const timestamp = new Date().toISOString();

  try {
    await db.execute(sql`select 1`);

    return withDesktopCors(
      request,
      NextResponse.json({
        ok: true,
        service: "vault",
        database: "ok",
        timestamp,
      }),
    );
  } catch {
    return withDesktopCors(
      request,
      NextResponse.json(
        {
          ok: false,
          service: "vault",
          database: "unreachable",
          timestamp,
        },
        { status: 503 },
      ),
    );
  }
}
