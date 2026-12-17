import { beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Rules every MCP tool keeps, checked on the real tool list: declared effects
 * that agree with the rate limiter's idea of a write, and a size each
 * conversation can afford. Nothing here touches a database.
 */

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/auth", () => ({ auth: async () => null }));
// Clients connect on first use, and nothing here uses one.
vi.mock("@/db", () => ({ db: {}, client: {}, connectionString: "postgres://unused" }));

type Tool = {
  name: string;
  title?: string;
  description?: string;
  inputSchema: unknown;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; openWorldHint?: boolean };
};

describe("the MCP tool list", () => {
  let tools: Tool[] = [];

  beforeAll(async () => {
    const { McpServer } = await import("@modelcontextprotocol/sdk/server/mcp.js");
    const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
    const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
    const { registerVaultTools } = await import("@/lib/mcp/register");
    const server = new McpServer({ name: "vault", version: "test" });
    registerVaultTools(server);
    const client = new Client({ name: "test", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    tools = (await client.listTools()).tools as Tool[];
    await client.close();
  }, 30_000);

  it("says for every tool what it may do to the user's data", async () => {
    const { EXTENSION_ACTION_TOOL, MCP_WRITE_TOOLS } = await import("@/lib/mcp/rate-limits");

    for (const tool of tools) {
      const writes = MCP_WRITE_TOOLS.has(tool.name) || tool.name === EXTENSION_ACTION_TOOL;
      expect(tool.annotations, tool.name).toMatchObject({ readOnlyHint: !writes, openWorldHint: false });
      if (writes) expect(typeof tool.annotations?.destructiveHint, tool.name).toBe("boolean");
    }

    const names = new Set(tools.map((tool) => tool.name));
    for (const name of MCP_WRITE_TOOLS) expect(names.has(name), name).toBe(true);
    for (const name of ["delete_document", "edit_document", "restore_version", "run_extension_action"]) {
      expect(tools.find((tool) => tool.name === name)?.annotations?.destructiveHint, name).toBe(true);
    }
  });

  it("stays small enough to carry in every conversation", async () => {
    const { INSTRUCTIONS_MAX_CHARS, vaultMcpInstructions } = await import("@/lib/mcp/instructions");
    expect(vaultMcpInstructions.length).toBeLessThanOrEqual(INSTRUCTIONS_MAX_CHARS);

    // What a model is given of a tool. Raise the total knowingly: it is paid
    // for in every conversation, whether or not Vault is used in it.
    const size = (tool: Tool) =>
      tool.name.length + (tool.description?.length ?? 0) + JSON.stringify(tool.inputSchema).length;
    for (const tool of tools) expect(tool.description?.length, tool.name).toBeLessThanOrEqual(450);
    expect(tools.reduce((total, tool) => total + size(tool), 0)).toBeLessThanOrEqual(23_000);
  });

  it("only names tools that exist", async () => {
    const { vaultMcpInstructions } = await import("@/lib/mcp/instructions");
    const names = new Set(tools.map((tool) => tool.name));
    const prose = [vaultMcpInstructions, ...tools.map((tool) => tool.description ?? "")].join("\n");
    const named = prose.match(/\b(?:get|list|read|search|create|move|update|delete|restore|embed|edit|append|insert|run|set)(?:_[a-z]+)+\b/g) ?? [];
    expect(named.length).toBeGreaterThan(10);
    for (const name of named) expect(names.has(name), name).toBe(true);
  });

  it("does not name an extension's actions in core text", async () => {
    const { vaultMcpInstructions } = await import("@/lib/mcp/instructions");
    expect(vaultMcpInstructions).not.toMatch(/vault\.[a-z]+\./);
  });
});
