import { beforeEach, describe, expect, it } from "vitest";

import {
  MAX_TRACKED_GRANTS,
  RECENT_CALLS_PER_GRANT,
  forgetMcpGrantUsage,
  getMcpGrantUsage,
  recordMcpCall,
  resetMcpUsage,
  trackedMcpGrantCount,
  type McpCallRecord,
} from "@/lib/mcp/usage";

function call(overrides: Partial<McpCallRecord> = {}): McpCallRecord {
  return {
    tool: "read_document",
    kind: "read",
    outcome: "ok",
    at: 1000,
    durationMs: 5,
    ...overrides,
  };
}

beforeEach(() => resetMcpUsage());

describe("MCP grant usage", () => {
  it("counts calls, writes, errors and refusals per grant", () => {
    recordMcpCall({ clientId: "c", userId: "u", call: call({ at: 1000 }) });
    recordMcpCall({
      clientId: "c",
      userId: "u",
      call: call({ tool: "edit_document", kind: "write", outcome: "error", at: 2000 }),
    });
    recordMcpCall({
      clientId: "c",
      userId: "u",
      call: call({ kind: "write", outcome: "rate_limited", at: 3000 }),
    });

    expect(getMcpGrantUsage("c", "u")).toMatchObject({
      clientId: "c",
      userId: "u",
      trackedSince: 1000,
      lastUsedAt: 3000,
      calls: 3,
      writes: 2,
      errors: 1,
      rateLimited: 1,
    });
    expect(getMcpGrantUsage("c", "u")?.recent.map((entry) => entry.at)).toEqual([
      3000, 2000, 1000,
    ]);
    expect(getMcpGrantUsage("c", "other")).toBeNull();
  });

  it("keeps only the newest calls per grant", () => {
    for (let i = 0; i < RECENT_CALLS_PER_GRANT + 5; i += 1) {
      recordMcpCall({ clientId: "c", userId: "u", call: call({ at: i }) });
    }

    const usage = getMcpGrantUsage("c", "u");
    expect(usage?.calls).toBe(RECENT_CALLS_PER_GRANT + 5);
    expect(usage?.recent).toHaveLength(RECENT_CALLS_PER_GRANT);
    expect(usage?.recent[0].at).toBe(RECENT_CALLS_PER_GRANT + 4);
  });

  it("evicts the least recently used grant past the cap", () => {
    for (let i = 0; i < MAX_TRACKED_GRANTS; i += 1) {
      recordMcpCall({ clientId: `c${i}`, userId: "u", call: call() });
    }
    // Touch the oldest so the second oldest is evicted instead.
    recordMcpCall({ clientId: "c0", userId: "u", call: call() });
    recordMcpCall({ clientId: "new", userId: "u", call: call() });

    expect(trackedMcpGrantCount()).toBe(MAX_TRACKED_GRANTS);
    expect(getMcpGrantUsage("c0", "u")).not.toBeNull();
    expect(getMcpGrantUsage("c1", "u")).toBeNull();
    expect(getMcpGrantUsage("new", "u")).not.toBeNull();
  });

  it("returns copies and forgets a grant on request", () => {
    recordMcpCall({ clientId: "c", userId: "u", call: call() });
    const copy = getMcpGrantUsage("c", "u");
    copy!.recent[0].tool = "tampered";
    copy!.calls = 99;
    expect(getMcpGrantUsage("c", "u")).toMatchObject({ calls: 1 });
    expect(getMcpGrantUsage("c", "u")?.recent[0].tool).toBe("read_document");

    forgetMcpGrantUsage("c", "u");
    expect(getMcpGrantUsage("c", "u")).toBeNull();
  });
});
