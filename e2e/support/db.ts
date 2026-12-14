import { readFileSync } from "node:fs";

import postgres from "postgres";

/**
 * The local database, for everything in `e2e/`. One handle per process: a
 * Playwright worker loads this module once, so every fixture and spec in it
 * shares these two connections. Specs import `sql` (from `./fixtures`) and
 * never create a pool of their own or call `sql.end()`: under `fullyParallel`
 * a file's `afterAll` runs once per group of its tests, and a worker that gets
 * a second group would find the handle closed.
 */

/** `.env.local` with the process environment on top. */
export function localEnv(): Record<string, string | undefined> {
  const env: Record<string, string> = {};
  let file = "";
  try {
    file = readFileSync(".env.local", "utf8");
  } catch {
    // No file: the environment alone.
  }
  for (const line of file.split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (match) env[match[1]] = match[2].trim().replace(/^"|"$/g, "");
  }
  return { ...env, ...process.env };
}

export function databaseUrl() {
  const url = localEnv().DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set and not in .env.local");
  return url;
}

/** Connects on first use, so importing it costs nothing. */
export const sql = postgres(databaseUrl(), { max: 2, onnotice: () => {} });
