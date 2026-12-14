import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { listAgentActions } from "@/lib/extension-host/server";
import {
  MCP_RATE_LIMITS,
  MCP_RATE_LIMIT_ERROR_CODE,
  checkMcpToolRateLimit,
  classifyMcpToolCall,
  extractToolCalls,
  rateLimitMessage,
  rateLimitedResponse,
  refuseOverBudgetToolCalls,
} from "@/lib/mcp/rate-limits";
import { getMcpGrantUsage, resetMcpUsage } from "@/lib/mcp/usage";
import { resetRateLimits } from "@/lib/rate-limit";

const grant = { clientId: "client-a", userId: "user-a" };

beforeEach(() => {
  resetRateLimits();
  resetMcpUsage();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("classifyMcpToolCall", () => {
  it("treats the built-in mutating tools as writes and the rest as reads", () => {
    for (const tool of [
      "edit_document",
      "append_to_document",
      "insert_at_heading",
      "create_document",
      "delete_document",
      "move_document",
      "restore_document",
      "restore_version",
      "update_document",
      "embed_asset",
      "create_folder",
      "create_snippet",
      "update_snippet",
      "set_document_snippets",
    ]) {
      expect(classifyMcpToolCall(tool, {})).toBe("write");
    }

    for (const tool of [
      "get_context",
      "read_document",
      "search_documents",
      "list_documents",
      "get_outline",
      "list_versions",
      "search_assets",
      "read_asset",
      "list_extension_actions",
      "list_snippets",
      "read_snippet",
      "get_snippet_guide",
      "get_visual_guide",
    ]) {
      expect(classifyMcpToolCall(tool, {})).toBe("read");
    }
  });

  it("follows an extension action's mutates flag and treats unknown actions as writes", () => {
    const actions = listAgentActions();
    const mutating = actions.find((entry) => entry.action.mutates === true);
    const reading = actions.find((entry) => entry.action.mutates !== true);

    expect(mutating).toBeDefined();
    expect(reading).toBeDefined();
    expect(
      classifyMcpToolCall("run_extension_action", { actionId: mutating!.action.id }),
    ).toBe("write");
    expect(
      classifyMcpToolCall("run_extension_action", { actionId: reading!.action.id }),
    ).toBe("read");
    expect(
      classifyMcpToolCall("run_extension_action", { actionId: "nope.missing" }),
    ).toBe("write");
    expect(classifyMcpToolCall("run_extension_action", undefined)).toBe("write");
  });
});

describe("extractToolCalls", () => {
  it("finds tools/call requests in a message or a batch and skips the rest", () => {
    expect(
      extractToolCalls({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "read_document", arguments: { id: "x" } },
      }),
    ).toEqual([{ id: 1, tool: "read_document", args: { id: "x" } }]);

    expect(
      extractToolCalls([
        { jsonrpc: "2.0", id: "a", method: "tools/list" },
        { jsonrpc: "2.0", method: "notifications/initialized" },
        { jsonrpc: "2.0", id: "b", method: "tools/call", params: { name: "edit_document" } },
        { jsonrpc: "2.0", method: "tools/call", params: { name: "no-id" } },
        { jsonrpc: "2.0", id: "c", method: "tools/call", params: {} },
        "garbage",
      ]),
    ).toEqual([{ id: "b", tool: "edit_document", args: undefined }]);

    expect(extractToolCalls(null)).toEqual([]);
  });
});

describe("checkMcpToolRateLimit", () => {
  it("allows the read budget per minute, then refuses with retry timing", () => {
    const now = 1_000_000;
    for (let i = 0; i < MCP_RATE_LIMITS.all.limit; i += 1) {
      expect(checkMcpToolRateLimit(grant, "read", now).ok).toBe(true);
    }

    const refused = checkMcpToolRateLimit(grant, "read", now + 1000);
    expect(refused).toMatchObject({ ok: false, scope: "all" });
    if (!refused.ok) expect(refused.retryAfterMs).toBe(59_000);

    // The next window starts fresh.
    expect(checkMcpToolRateLimit(grant, "read", now + 60_000).ok).toBe(true);
  });

  it("caps writes more strictly, without spending reads on refused writes", () => {
    const now = 2_000_000;
    for (let i = 0; i < MCP_RATE_LIMITS.write.limit; i += 1) {
      expect(checkMcpToolRateLimit(grant, "write", now).ok).toBe(true);
    }

    expect(checkMcpToolRateLimit(grant, "write", now)).toMatchObject({
      ok: false,
      scope: "write",
    });

    // 30 writes spent 30 of the 120 overall; 10 refused writes spent nothing.
    for (let i = 0; i < 10; i += 1) checkMcpToolRateLimit(grant, "write", now);
    for (let i = 0; i < MCP_RATE_LIMITS.all.limit - MCP_RATE_LIMITS.write.limit; i += 1) {
      expect(checkMcpToolRateLimit(grant, "read", now).ok).toBe(true);
    }
    expect(checkMcpToolRateLimit(grant, "read", now).ok).toBe(false);
  });

  it("keys budgets by client and user", () => {
    const now = 3_000_000;
    for (let i = 0; i < MCP_RATE_LIMITS.write.limit; i += 1) {
      checkMcpToolRateLimit(grant, "write", now);
    }

    expect(checkMcpToolRateLimit(grant, "write", now).ok).toBe(false);
    expect(checkMcpToolRateLimit({ ...grant, userId: "user-b" }, "write", now).ok).toBe(true);
    expect(checkMcpToolRateLimit({ ...grant, clientId: "client-b" }, "write", now).ok).toBe(true);
  });
});

describe("rateLimitedResponse", () => {
  const decision = {
    ok: false as const,
    scope: "write" as const,
    limit: 30,
    windowMs: 60_000,
    retryAfterMs: 12_300,
  };

  it("answers a single request with a JSON-RPC error carrying retry timing", async () => {
    const response = rateLimitedResponse(
      { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "edit_document" } },
      decision,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    const body = await response.json();
    expect(body).toEqual({
      jsonrpc: "2.0",
      id: 7,
      error: {
        code: MCP_RATE_LIMIT_ERROR_CODE,
        message:
          "Rate limit exceeded: at most 30 write tool calls per minute for this connection. Retry in 13 seconds.",
        data: {
          reason: "rate_limited",
          scope: "write",
          limit: 30,
          windowSeconds: 60,
          retryAfterSeconds: 13,
        },
      },
    });
  });

  it("answers every request of a batch", async () => {
    const response = rateLimitedResponse(
      [
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "edit_document" } },
        { jsonrpc: "2.0", method: "notifications/progress" },
        { jsonrpc: "2.0", id: 2, method: "tools/list" },
      ],
      decision,
    );
    const body = (await response.json()) as Array<{ id: number }>;
    expect(body.map((entry) => entry.id)).toEqual([1, 2]);
  });
});

describe("the image budget", () => {
  it("limits read_asset on its own, without touching other reads", () => {
    const now = 2_000_000;
    for (let i = 0; i < MCP_RATE_LIMITS.image.limit; i += 1) {
      expect(checkMcpToolRateLimit(grant, "read", now, "read_asset").ok).toBe(true);
    }

    const refused = checkMcpToolRateLimit(grant, "read", now, "read_asset");
    expect(refused).toMatchObject({ ok: false, scope: "image" });
    if (!refused.ok) {
      expect(rateLimitMessage(refused)).toContain(
        `at most ${MCP_RATE_LIMITS.image.limit} image reads per minute`,
      );
    }
    expect(checkMcpToolRateLimit(grant, "read", now, "read_document").ok).toBe(true);
  });

  it("still spends the overall budget", () => {
    const now = 3_000_000;
    for (let i = 0; i < MCP_RATE_LIMITS.all.limit; i += 1) {
      checkMcpToolRateLimit(grant, "read", now, "read_document");
    }

    expect(checkMcpToolRateLimit(grant, "read", now, "read_asset")).toMatchObject({
      ok: false,
      scope: "all",
    });
  });
});

describe("refuseOverBudgetToolCalls", () => {
  const authInfo: AuthInfo = {
    token: "t",
    clientId: grant.clientId,
    scopes: [],
    extra: { userId: grant.userId },
  };

  function post(body: unknown) {
    return new Request("http://localhost/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  const call = (id: number, name = "read_document") => ({
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name, arguments: { documentId: "secret-doc", markdown: "secret text" } },
  });

  it("lets calls through until the budget is spent, then refuses and records it", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);

    for (let i = 0; i < MCP_RATE_LIMITS.write.limit; i += 1) {
      expect(await refuseOverBudgetToolCalls(post(call(i, "edit_document")), authInfo)).toBeNull();
    }

    const refusal = await refuseOverBudgetToolCalls(post(call(99, "edit_document")), authInfo);
    expect(refusal).not.toBeNull();
    const body = await refusal!.json();
    expect(body.id).toBe(99);
    expect(body.error.code).toBe(MCP_RATE_LIMIT_ERROR_CODE);

    const usage = getMcpGrantUsage(grant.clientId, grant.userId);
    expect(usage).toMatchObject({ calls: 1, rateLimited: 1, writes: 1 });
    expect(usage?.recent[0]).toMatchObject({ tool: "edit_document", outcome: "rate_limited" });

    // The log line names the tool and ids, never the arguments.
    const logged = vi.mocked(console.info).mock.calls.map((args) => String(args[0]));
    expect(logged).toHaveLength(1);
    expect(JSON.parse(logged[0])).toMatchObject({
      scope: "mcp",
      event: "tool_call",
      tool: "edit_document",
      outcome: "rate_limited",
      userId: grant.userId,
      clientId: grant.clientId,
      limitScope: "write",
    });
    expect(logged[0]).not.toContain("secret");

    // Reads still have budget left.
    expect(await refuseOverBudgetToolCalls(post(call(100)), authInfo)).toBeNull();
  });

  it("never limits discovery, unauthenticated requests, GETs or unreadable bodies", async () => {
    for (let i = 0; i < MCP_RATE_LIMITS.all.limit; i += 1) {
      checkMcpToolRateLimit(grant, "read");
    }

    expect(
      await refuseOverBudgetToolCalls(post({ jsonrpc: "2.0", id: 1, method: "tools/list" }), authInfo),
    ).toBeNull();
    expect(await refuseOverBudgetToolCalls(post(call(1)), undefined)).toBeNull();
    expect(
      await refuseOverBudgetToolCalls(new Request("http://localhost/api/mcp"), authInfo),
    ).toBeNull();
    expect(
      await refuseOverBudgetToolCalls(
        new Request("http://localhost/api/mcp", { method: "POST", body: "{not json" }),
        authInfo,
      ),
    ).toBeNull();
  });

  it("leaves the request body readable for the MCP handler", async () => {
    const request = post(call(1));
    await refuseOverBudgetToolCalls(request, authInfo);
    expect(await request.json()).toMatchObject({ id: 1 });
  });
});
