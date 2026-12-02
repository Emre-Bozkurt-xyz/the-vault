import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { instrumentMcpTools, instrumentToolCallback } from "@/lib/mcp/observability";
import { getMcpGrantUsage, resetMcpUsage } from "@/lib/mcp/usage";

const extra = {
  authInfo: { clientId: "client-a", extra: { userId: "user-a" } },
};

function clock(...times: number[]) {
  const queue = [...times];
  return () => queue.shift() ?? 0;
}

function loggedEvents() {
  return vi
    .mocked(console.info)
    .mock.calls.map((args) => JSON.parse(String(args[0])) as Record<string, unknown>);
}

beforeEach(() => {
  resetMcpUsage();
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});

afterEach(() => vi.restoreAllMocks());

describe("instrumentToolCallback", () => {
  it("passes the result through and logs and records a successful call", async () => {
    const result = { content: [{ type: "text", text: "secret body" }] };
    const wrapped = instrumentToolCallback(
      "read_document",
      async () => result,
      clock(1000, 1042),
    );

    await expect(wrapped({ documentId: "doc-1" }, extra)).resolves.toBe(result);

    expect(loggedEvents()).toEqual([
      {
        scope: "mcp",
        event: "tool_call",
        tool: "read_document",
        kind: "read",
        outcome: "ok",
        userId: "user-a",
        clientId: "client-a",
        durationMs: 42,
      },
    ]);
    expect(JSON.stringify(loggedEvents())).not.toContain("secret");
    expect(JSON.stringify(loggedEvents())).not.toContain("doc-1");
    expect(getMcpGrantUsage("client-a", "user-a")?.recent[0]).toEqual({
      tool: "read_document",
      kind: "read",
      outcome: "ok",
      at: 1042,
      durationMs: 42,
    });
  });

  it("records an isError result as an error", async () => {
    const wrapped = instrumentToolCallback("edit_document", async () => ({
      content: [{ type: "text", text: "Anchor not found: private words" }],
      isError: true,
    }));

    await wrapped({ documentId: "d", edits: [] }, extra);

    expect(loggedEvents()[0]).toMatchObject({ outcome: "error", kind: "write" });
    expect(JSON.stringify(loggedEvents())).not.toContain("private words");
    expect(getMcpGrantUsage("client-a", "user-a")).toMatchObject({ errors: 1, writes: 1 });
  });

  it("records a thrown error and rethrows it", async () => {
    const wrapped = instrumentToolCallback("create_document", async () => {
      throw new Error("boom");
    });

    await expect(wrapped({}, extra)).rejects.toThrow("boom");
    expect(loggedEvents()[0]).toMatchObject({ outcome: "error", tool: "create_document" });
  });

  it("supports tools without arguments and names extension actions", async () => {
    const noArgs = instrumentToolCallback("list_folders", async (...args: unknown[]) => args.length);
    await expect(noArgs(extra)).resolves.toBe(1);

    const action = instrumentToolCallback("run_extension_action", async () => ({ content: [] }));
    await action({ actionId: "missing.action", input: { text: "hidden" } }, extra);

    const events = loggedEvents();
    expect(events[0]).toMatchObject({ tool: "list_folders", kind: "read" });
    expect(events[1]).toMatchObject({
      tool: "run_extension_action",
      action: "missing.action",
      kind: "write",
    });
    expect(JSON.stringify(events)).not.toContain("hidden");
  });

  it("logs without recording when the call has no grant", async () => {
    const wrapped = instrumentToolCallback("read_document", async () => ({ content: [] }));
    await wrapped({}, {});

    expect(loggedEvents()[0]).toMatchObject({ userId: null, clientId: null });
    expect(getMcpGrantUsage("client-a", "user-a")).toBeNull();
  });
});

describe("instrumentMcpTools", () => {
  it("wraps callbacks registered after it runs", async () => {
    const registered: Array<{ name: string; callback: (...args: unknown[]) => unknown }> = [];
    const server = {
      registerTool(name: string, _config: unknown, callback: (...args: unknown[]) => unknown) {
        registered.push({ name, callback });
        return {};
      },
    };

    instrumentMcpTools(server as unknown as McpServer);
    server.registerTool("get_outline", {}, async () => ({ content: [] }));

    expect(registered[0].name).toBe("get_outline");
    await registered[0].callback({ documentId: "d" }, extra);
    expect(loggedEvents()[0]).toMatchObject({ tool: "get_outline", outcome: "ok" });
  });
});
