/**
 * In-process usage record for MCP grants (one OAuth client acting for one
 * user), so the owner can see what a connected app has been doing (Settings →
 * Connected apps) without a schema change.
 *
 * Deliberately small and bounded: per grant, lifetime counters and the last
 * `RECENT_CALLS_PER_GRANT` calls (tool name, extension action id, outcome,
 * time, duration; never arguments or document content), for at most
 * `MAX_TRACKED_GRANTS` grants, least recently used evicted first. Vault runs as
 * one instance, so this is complete while the server is up; it resets on
 * restart (every deploy), which the UI says plainly.
 *
 * The store hangs off `globalThis` because Next can instantiate a module once
 * per server bundle: the MCP route handler records here, and the settings
 * loader and server actions read here, and they must see the same map.
 */

export type McpCallOutcome = "ok" | "error" | "rate_limited";
export type McpCallKind = "read" | "write";

export type McpCallRecord = {
  tool: string;
  /** Extension action id for `run_extension_action`; ids are not content. */
  action?: string;
  kind: McpCallKind;
  outcome: McpCallOutcome;
  /** Epoch milliseconds the call finished (or was refused). */
  at: number;
  durationMs: number;
};

export type McpGrantUsage = {
  clientId: string;
  userId: string;
  /** When this server process first saw a call for the grant. */
  trackedSince: number;
  lastUsedAt: number;
  calls: number;
  writes: number;
  errors: number;
  rateLimited: number;
  /** Newest first. */
  recent: McpCallRecord[];
};

export const MAX_TRACKED_GRANTS = 500;
export const RECENT_CALLS_PER_GRANT = 20;

type UsageStore = Map<string, McpGrantUsage>;

const globalKey = Symbol.for("vault.mcp.usage");

function store(): UsageStore {
  const holder = globalThis as typeof globalThis & {
    [globalKey]?: UsageStore;
  };
  holder[globalKey] ??= new Map();
  return holder[globalKey];
}

export function mcpGrantKey(clientId: string, userId: string): string {
  return `${clientId}\u0000${userId}`;
}

export function recordMcpCall(input: {
  clientId: string;
  userId: string;
  call: McpCallRecord;
}): void {
  const usage = store();
  const key = mcpGrantKey(input.clientId, input.userId);
  const existing = usage.get(key);
  const entry: McpGrantUsage = existing ?? {
    clientId: input.clientId,
    userId: input.userId,
    trackedSince: input.call.at,
    lastUsedAt: input.call.at,
    calls: 0,
    writes: 0,
    errors: 0,
    rateLimited: 0,
    recent: [],
  };

  entry.lastUsedAt = Math.max(entry.lastUsedAt, input.call.at);
  entry.calls += 1;
  if (input.call.kind === "write") entry.writes += 1;
  if (input.call.outcome === "error") entry.errors += 1;
  if (input.call.outcome === "rate_limited") entry.rateLimited += 1;
  entry.recent.unshift({ ...input.call });
  if (entry.recent.length > RECENT_CALLS_PER_GRANT) {
    entry.recent.length = RECENT_CALLS_PER_GRANT;
  }

  // Re-insert so Map order is least recently used first.
  usage.delete(key);
  usage.set(key, entry);

  while (usage.size > MAX_TRACKED_GRANTS) {
    const oldest = usage.keys().next().value;
    if (oldest === undefined) break;
    usage.delete(oldest);
  }
}

/** A copy of one grant's usage, or null when this process has seen no calls. */
export function getMcpGrantUsage(
  clientId: string,
  userId: string,
): McpGrantUsage | null {
  const entry = store().get(mcpGrantKey(clientId, userId));
  return entry
    ? { ...entry, recent: entry.recent.map((call) => ({ ...call })) }
    : null;
}

/** Drops a grant's usage, e.g. when the owner revokes it. */
export function forgetMcpGrantUsage(clientId: string, userId: string): void {
  store().delete(mcpGrantKey(clientId, userId));
}

/** Test helper. */
export function resetMcpUsage(): void {
  store().clear();
}

/** Test helper. */
export function trackedMcpGrantCount(): number {
  return store().size;
}
