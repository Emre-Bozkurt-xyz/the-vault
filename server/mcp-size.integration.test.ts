import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * What the MCP tools cost an agent: the tool list and instructions every
 * conversation pays for, and the size of typical answers, over this repo's own
 * docs as notes (from a fixed commit, so runs compare). Prints a table.
 *
 *   TEST_DATABASE_URL=postgres://vault:vault@localhost:5432/vault npx vitest run server/mcp-size
 *
 * MCP_SIZE_JSON=<file> saves the sizes; MCP_SIZE_COMPARE=<file> prints the
 * change against a saved run; MCP_SIZE_SHOW="<label>" prints one answer.
 * Sizes are characters: about 4 to a token of prose, about 2 for ids.
 */

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/auth", () => ({ auth: async () => null }));

const databaseUrl = process.env.TEST_DATABASE_URL;
const CORPUS_REF = "d626b16";

type ToolResult = { content: { type: string; text?: string }[]; isError?: boolean };
type Handler = (args: Record<string, unknown>, extra: unknown) => Promise<ToolResult>;
type ToolConfig = { inputSchema?: Record<string, never> };

const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 1e8 });

/** The notes, as [folder path, title, markdown]. */
function corpus(): [string, string, string][] {
  return git("ls-tree", "-r", "--name-only", CORPUS_REF, "docs", "content/docs")
    .split("\n")
    .filter((file) => file.endsWith(".md") && !file.startsWith("docs/archive/"))
    .map((file) => {
      const name = file.split("/").at(-1)!.replace(/\.md$/, "");
      const markdown = git("show", `${CORPUS_REF}:${file}`).replace(/\r\n/g, "\n");
      if (file === "docs/README.md") return [".kb", "README", markdown];
      if (file === "docs/STATUS.md") return [".kb", "Index", markdown];
      if (file.startsWith("docs/reference/")) return [".kb/reference", name, markdown];
      if (file.startsWith("content/docs/")) return [`Guides/${file.split("/")[2]}`, name, markdown];
      return ["Plans", name, markdown];
    });
}

describe.skipIf(!databaseUrl)("MCP answer sizes (database)", () => {
  let db: (typeof import("@/db"))["db"];
  let client: (typeof import("@/db"))["client"];
  let schema: typeof import("@/db/schema");
  let orm: typeof import("drizzle-orm");
  const user = randomUUID();
  const ids = new Map<string, string>();
  const handlers = new Map<string, { config: ToolConfig; handler: Handler }>();
  const sizes: Record<string, number> = {};
  let toolList = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = databaseUrl;
    ({ db, client } = await import("@/db"));
    schema = await import("@/db/schema");
    orm = await import("drizzle-orm");

    const { McpServer } = await import("@modelcontextprotocol/sdk/server/mcp.js");
    const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
    const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
    const { registerVaultTools } = await import("@/lib/mcp/register");

    registerVaultTools({
      registerTool: (name: string, config: ToolConfig, handler: Handler) =>
        handlers.set(name, { config, handler }),
    } as never);

    const server = new McpServer({ name: "vault", version: "test" });
    registerVaultTools(server);
    const mcpClient = new Client({ name: "test", version: "1" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), mcpClient.connect(b)]);
    toolList = JSON.stringify((await mcpClient.listTools()).tools);
    await mcpClient.close();

    await db.insert(schema.users).values({ id: user, name: "MCP size" });
    await db.insert(schema.userExtensionSettings).values(
      ["tasks", "calendar", "calc", "dictionary", "stickers", "kitchen", "mermaid"].map((id) => ({
        userId: user,
        extensionId: `vault.${id}`,
        enabled: true,
      })),
    );

    const folders = new Map<string, string>();
    const folderId = async (path: string): Promise<string> => {
      const known = folders.get(path);
      if (known) return known;
      const parts = path.split("/");
      const parentId = parts.length > 1 ? await folderId(parts.slice(0, -1).join("/")) : null;
      const [row] = await db
        .insert(schema.folders)
        .values({ ownerId: user, parentId, name: parts.at(-1)! })
        .returning({ id: schema.folders.id });
      folders.set(path, row!.id);
      return row!.id;
    };

    for (const [folder, title, markdown] of corpus()) {
      const [row] = await db
        .insert(schema.documents)
        .values({ ownerId: user, title, markdown, folderId: await folderId(folder) })
        .returning({ id: schema.documents.id });
      ids.set(title, row!.id);
    }
  }, 60_000);

  afterAll(async () => {
    if (!db) return;
    await db.delete(schema.users).where(orm.eq(schema.users.id, user));
    await client.end();
  });

  /** Calls a tool with its defaults applied, as the MCP server does. */
  async function call(name: string, args: Record<string, unknown>) {
    const { z } = await import("zod");
    const tool = handlers.get(name);
    if (!tool) return null;
    const parsed = z.object(tool.config.inputSchema ?? {}).parse(args);
    return tool.handler(parsed, { authInfo: { extra: { userId: user } } });
  }

  it("measures what a conversation and typical calls cost", async () => {
    const { vaultMcpInstructions } = await import("@/lib/mcp/instructions");
    const large = ids.get("24_TASKS_AND_AGENDA_PLAN")!;
    const cases: [string, string, Record<string, unknown>][] = [
      ["list_folders", "list_folders", {}],
      ["list_folders, with documents", "list_folders", { includeDocuments: true }],
      ["list_documents, defaults", "list_documents", {}],
      ["search, two words", "search_documents", { query: "folder templates" }],
      ["search, broad word", "search_documents", { query: "document" }],
      ["get_context, with a task", "get_context", { task: "Change how collaboration permissions work for shared documents" }],
      ["get_context, no task", "get_context", {}],
      ["outline, large document", "get_outline", { documentId: large }],
      ["read, small document", "read_document", { documentId: ids.get("friends") }],
      ["read, medium document", "read_document", { documentId: ids.get("editor") }],
      ["read, very large document", "read_document", { documentId: large }],
      ["read, one section", "read_document", { documentId: ids.get("callouts"), heading: "Fold markers" }],
      ["extension actions, all", "list_extension_actions", {}],
      ["extension actions, one extension", "list_extension_actions", { extension: "tasks" }],
      ["snippet guide", "get_snippet_guide", {}],
      ["snippet guide, two sections", "get_snippet_guide", { section: ["The class contract", "What CSS is allowed"] }],
      ["visual guide", "get_visual_guide", {}],
      ["guide list", "read_guide", {}],
    ];

    sizes["every conversation: instructions"] = vaultMcpInstructions.length;
    sizes["every conversation: tool list"] = toolList.length;

    for (const [label, name, args] of cases) {
      const result = await call(name, args);
      if (!result) continue;
      const body = result.content.map((block) => block.text ?? "").join("\n");
      if (result.isError) console.error(`${label}: ${body}`);
      sizes[label] = body.length;
      if (process.env.MCP_SIZE_SHOW === label) console.log(body);
    }

    const before: Record<string, number> = process.env.MCP_SIZE_COMPARE
      ? JSON.parse(fs.readFileSync(process.env.MCP_SIZE_COMPARE, "utf8"))
      : {};
    console.log(
      Object.entries(sizes)
        .map(([label, size]) => {
          const was = before[label];
          const change = was ? `  was ${String(was).padStart(7)}  ${Math.round((size / was - 1) * 100)}%` : "";
          return `${label.padEnd(36)} ${String(size).padStart(7)}${change}`;
        })
        .join("\n"),
    );
    if (process.env.MCP_SIZE_JSON) {
      fs.writeFileSync(process.env.MCP_SIZE_JSON, JSON.stringify(sizes, null, 2));
    }
    expect(Object.keys(sizes).length).toBeGreaterThan(10);
  }, 60_000);
});
