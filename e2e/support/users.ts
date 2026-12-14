import { randomBytes, randomUUID } from "node:crypto";

import postgres from "postgres";

import { databaseUrl, sql } from "./db";
import { deleteUserObjects } from "./storage";

/**
 * The suite's own users. Nothing in `e2e/` signs in through the login page:
 * a user is a row in `users` plus an Auth.js database session (`sessions`),
 * and a browser is signed in by carrying that session's cookie
 * ({@link sessionState}). Dev login is never used, because it deletes the
 * user's other sessions, which would log out every other run on the stack.
 *
 * Every user's email is `e2e-<process tag>-…@e2e.vault.local`. The process
 * that made them holds a Postgres advisory lock on its tag for as long as it
 * lives, so {@link sweepDeadRuns} can tell a crashed run's leftovers (lock
 * free) from a run that is still going (lock held) and never touches the
 * latter, or any user that does not match the pattern.
 */

export type E2EUser = {
  id: string;
  name: string;
  email: string;
  username: string;
  /** The value of the `authjs.session-token` cookie. */
  sessionToken: string;
};

const EMAIL_DOMAIN = "e2e.vault.local";
const EMAIL_PATTERN = `e2e-%@${EMAIL_DOMAIN}`;
/** First key of the two-key advisory lock; the app only uses one-key locks. */
const LOCK_CLASS = 0x65327565;
/** Enough for the uploads of `media-library` and `restore-missing` (the default tier is far smaller). */
const STORAGE_QUOTA_BYTES = 10 * 1024 * 1024 * 1024;

const processTag = randomBytes(4).toString("hex");

// Session-level locks live and die with their connection, so the lock has one
// of its own that is never recycled (postgres.js would otherwise replace a
// connection after 30 to 60 minutes).
let lockClient: ReturnType<typeof postgres> | null = null;
let processLock: Promise<void> | null = null;

function lockSql() {
  return (lockClient ??= postgres(databaseUrl(), {
    max: 1,
    idle_timeout: 0,
    max_lifetime: 24 * 60 * 60,
    onnotice: () => {},
  }));
}

function holdProcessLock() {
  return (processLock ??= lockSql()`select pg_advisory_lock(${LOCK_CLASS}::int, hashtext(${processTag}))`.then(
    () => undefined,
  ));
}

/**
 * A signed-in user that has finished onboarding. `kind` is a short label for
 * the email ("owner", "collaborator", …); `name` is what the app shows.
 */
export async function createUser(kind: string, name: string): Promise<E2EUser> {
  await holdProcessLock();
  const slug = randomBytes(4).toString("hex");
  const email = `e2e-${processTag}-${kind}-${slug}@${EMAIL_DOMAIN}`;
  const username = `e2e_${processTag}_${slug}`;
  const [row] = await sql<{ id: string }[]>`
    insert into users (name, email, username, profile_completed_at, storage_quota_override_bytes)
    values (${name}, ${email}, ${username}, now(), ${STORAGE_QUOTA_BYTES})
    returning id`;
  const sessionToken = await createSession(row.id);
  return { id: row.id, name, email, username, sessionToken };
}

/** One more session for a user, valid for 30 days (Auth.js rewrites nothing that fresh). */
export async function createSession(userId: string) {
  const sessionToken = randomUUID();
  await sql`
    insert into sessions (session_token, user_id, expires)
    values (${sessionToken}, ${userId}, now() + interval '30 days')`;
  return sessionToken;
}

/**
 * Deletes these users, everything their rows cascade to (sessions, documents,
 * folders, settings, assets, snippets, …) and their objects in the local
 * bucket. Only ever removes users made by {@link createUser}. Always removes
 * the database rows even when the optional local storage container is stopped.
 */
export async function deleteUsers(ids: string[]) {
  if (ids.length === 0) return;
  const rows = await sql<{ id: string }[]>`
    select id from users where id in ${sql(ids)} and email like ${EMAIL_PATTERN}`;
  const own = rows.map((row) => row.id);
  if (own.length === 0) return;

  // Only hit the local bucket for users that actually created an asset row.
  const withAssets = (
    await sql<{ owner_id: string }[]>`select distinct owner_id from assets where owner_id in ${sql(own)}`
  ).map((row) => row.owner_id);

  const sweepBucket = async () => {
    if (withAssets.length === 0) return;
    try {
      await deleteUserObjects(withAssets);
    } catch (error) {
      console.warn(`[e2e] skipping local bucket cleanup (is storage running?): ${String(error)}`);
    }
  };

  try {
    await sweepBucket();
  } finally {
    await sql`delete from users where id in ${sql(own)}`;
  }
  // A rendition that was still being written when the row went.
  await sweepBucket();
}

/**
 * Removes the users a crashed run left behind: those matching the e2e email
 * pattern whose process no longer holds its lock. Safe while other runs are
 * going. Returns how many it removed.
 */
export async function sweepDeadRuns() {
  const rows = await sql<{ id: string; email: string }[]>`select id, email from users where email like ${EMAIL_PATTERN}`;
  const byTag = new Map<string, string[]>();
  for (const row of rows) {
    const tag = /^e2e-([0-9a-f]{8})-/.exec(row.email)?.[1];
    if (!tag || tag === processTag) continue;
    byTag.set(tag, [...(byTag.get(tag) ?? []), row.id]);
  }
  let removed = 0;
  const lock = lockSql();
  for (const [tag, ids] of byTag) {
    const [{ free }] = await lock<{ free: boolean }[]>`
      select pg_try_advisory_lock(${LOCK_CLASS}::int, hashtext(${tag})) as free`;
    if (!free) continue;
    try {
      await deleteUsers(ids);
      removed += ids.length;
    } finally {
      await lock`select pg_advisory_unlock(${LOCK_CLASS}::int, hashtext(${tag}))`;
    }
  }
  return removed;
}

/** Closes this process's connections. Only for a process that is done (global setup); never in a spec. */
export async function closeConnections() {
  await lockClient?.end({ timeout: 5 });
  lockClient = null;
  processLock = null;
  await sql.end({ timeout: 5 });
}

/** A browser or request context's `storageState` that is signed in as `user`. */
export function sessionState(user: Pick<E2EUser, "sessionToken">, baseURL: string | undefined) {
  const url = new URL(baseURL ?? "http://localhost:3000");
  const secure = url.protocol === "https:";
  return {
    cookies: [
      {
        // Auth.js prefixes the name on https (`server/desktop-auth.ts`).
        name: secure ? "__Secure-authjs.session-token" : "authjs.session-token",
        value: user.sessionToken,
        domain: url.hostname,
        path: "/",
        expires: -1,
        httpOnly: true,
        secure,
        sameSite: "Lax" as const,
      },
    ],
    origins: [],
  };
}
