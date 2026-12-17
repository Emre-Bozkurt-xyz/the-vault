import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * The MCP snippet tools (`lib/mcp/snippet-tools.ts`) and the helpers under
 * them against a real Postgres: an owner creates, edits and attaches their own
 * snippets; a collaborator and a stranger can neither see nor change a
 * document's snippets, nor reach someone else's snippet. Throwaway users,
 * cascaded away afterwards.
 *
 *   TEST_DATABASE_URL=postgres://vault:vault@localhost:5432/vault npx vitest run server/snippets
 */

// Outside a Next request there is no cache to revalidate.
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/auth", () => ({ auth: async () => null }));

const databaseUrl = process.env.TEST_DATABASE_URL;

type ToolResult = { content: { type: string; text?: string }[]; isError?: boolean };
type Handler = (args: Record<string, unknown>, extra: unknown) => Promise<ToolResult>;

describe.skipIf(!databaseUrl)("snippet MCP tools (database)", () => {
  type Db = typeof import("@/db");
  let db: Db["db"];
  let client: Db["client"];
  let schema: typeof import("@/db/schema");
  let orm: typeof import("drizzle-orm");
  let snippets: typeof import("@/server/snippets");
  const tools = new Map<string, Handler>();

  const owner = randomUUID();
  const collaborator = randomUUID();
  const stranger = randomUUID();
  const userIds = [owner, collaborator, stranger];
  let doc: string;

  async function call(userId: string, tool: string, args: Record<string, unknown>) {
    const handler = tools.get(tool);
    if (!handler) throw new Error(`No tool ${tool}`);
    const result = await handler(args, { authInfo: { extra: { userId } } });
    const body = result.content[0]?.text ?? "";
    return {
      error: result.isError ? body : null,
      data: result.isError ? null : tryJson(body),
      // A text returned with its facts comes in a block of its own.
      text: result.content[1]?.text,
    };
  }

  function tryJson(value: string) {
    try {
      return JSON.parse(value) as Record<string, unknown>;
    } catch {
      return { text: value };
    }
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = databaseUrl;
    ({ db, client } = await import("@/db"));
    schema = await import("@/db/schema");
    orm = await import("drizzle-orm");
    snippets = await import("@/server/snippets");
    const { registerVaultSnippetTools } = await import("@/lib/mcp/snippet-tools");
    registerVaultSnippetTools({
      registerTool: (name: string, _config: unknown, handler: Handler) => tools.set(name, handler),
    } as never);

    await db.insert(schema.users).values(userIds.map((id, n) => ({ id, name: `Snippet tools user ${n}` })));
    [{ id: doc }] = await db
      .insert(schema.documents)
      .values({ ownerId: owner, title: "Snippet tools doc" })
      .returning({ id: schema.documents.id });
    await db.insert(schema.documentPermissions).values({ documentId: doc, userId: collaborator, role: "editor" });
  });

  afterAll(async () => {
    if (!db) return;
    await db.delete(schema.users).where(orm.inArray(schema.users.id, userIds));
    await client.end();
  });

  it("creates a snippet with its CSS compiled and attaches it", async () => {
    const created = await call(owner, "create_snippet", {
      name: "Headings",
      css: ".vault-md-h1 { color: rebeccapurple; }",
      attachTo: doc,
    });
    expect(created.error).toBeNull();
    expect(created.data).toMatchObject({ name: "Headings", status: "ok", diagnostics: [] });
    expect(created.data?.documentSnippets).toEqual([{ id: created.data?.id, name: "Headings", status: "ok" }]);
    expect(await snippets.getActiveSnippetCssForDocument(doc)).toContain("rebeccapurple");
  });

  it("reports what the compiler dropped", async () => {
    const created = await call(owner, "create_snippet", {
      name: "Remote font",
      css: ".vault-md-p { background: url(https://example.com/x.png); color: teal; }",
    });
    expect(created.error).toBeNull();
    expect((created.data?.diagnostics as unknown[]).length).toBeGreaterThan(0);
  });

  it("refuses a duplicate name and an attach to a document the user does not own", async () => {
    expect((await call(owner, "create_snippet", { name: "Headings", css: "" })).error).toMatch(/already exists/);
    const refused = await call(collaborator, "create_snippet", { name: "Mine", css: "", attachTo: doc });
    expect(refused.error).toMatch(/owner/);
    // Checked before creating, so nothing was left behind.
    expect(await snippets.listSnippetsForUser(collaborator)).toEqual([]);
  });

  it("reads and edits a snippet by name, with anchored edits", async () => {
    const read = await call(owner, "read_snippet", { snippet: "headings" });
    expect(read.data).toMatchObject({ name: "Headings" });
    expect(read.text).toBe(".vault-md-h1 { color: rebeccapurple; }");
    expect(read.data?.documents).toEqual([{ id: doc, path: "Snippet tools doc" }]);

    const updated = await call(owner, "update_snippet", {
      snippet: "Headings",
      edits: [{ old_string: "rebeccapurple", new_string: "darkorange" }],
    });
    expect(updated.error).toBeNull();
    expect(updated.data).toMatchObject({ status: "ok" });
    expect(await snippets.getActiveSnippetCssForDocument(doc)).toContain("darkorange");

    expect((await call(owner, "update_snippet", { snippet: "Headings", edits: [{ old_string: "nope", new_string: "x" }] })).error)
      .toMatch(/not found/);
    expect((await call(owner, "update_snippet", { snippet: "Headings" })).error).toMatch(/Nothing to change/);
  });

  it("sets, reorders and clears a document's snippets", async () => {
    const order = ["Remote font", "Headings"];
    const set = await call(owner, "set_document_snippets", { documentId: doc, snippets: order });
    expect(set.data).toMatchObject({ changed: true });
    expect((set.data?.snippets as { name: string }[]).map((row) => row.name)).toEqual(order);

    const again = await call(owner, "set_document_snippets", { documentId: doc, snippets: order });
    expect(again.data).toMatchObject({ changed: false });

    const listed = await call(owner, "list_snippets", { documentId: doc });
    expect((listed.data?.snippets as { name: string }[]).map((row) => row.name)).toEqual(order);

    const cleared = await call(owner, "set_document_snippets", { documentId: doc, snippets: [] });
    expect(cleared.data).toMatchObject({ changed: true, snippets: [] });
    expect(await snippets.getActiveSnippetCssForDocument(doc)).toBe("");
    // Detaching never deletes.
    expect((await snippets.listSnippetsForUser(owner)).map((row) => row.name).sort()).toEqual(["Headings", "Remote font"]);
  });

  it("keeps collaborators, strangers and other users' snippets out", async () => {
    expect((await call(collaborator, "list_snippets", { documentId: doc })).error).toMatch(/owner/);
    expect((await call(collaborator, "set_document_snippets", { documentId: doc, snippets: [] })).error).toMatch(/owner/);
    // A stranger cannot tell the document exists.
    expect((await call(stranger, "list_snippets", { documentId: doc })).error).toMatch(/not found/);
    expect((await call(stranger, "set_document_snippets", { documentId: doc, snippets: [] })).error).toMatch(/not found/);

    const [theirs] = await snippets.listSnippetsForUser(owner);
    expect((await call(stranger, "read_snippet", { snippet: theirs.id })).error).toMatch(/Snippet not found/);
    expect((await call(stranger, "update_snippet", { snippet: theirs.id, css: "" })).error).toMatch(/Snippet not found/);

    // The owner cannot attach someone else's snippet either.
    const created = await snippets.createSnippetForUser(stranger, { name: "Strangers" });
    expect(created.ok).toBe(true);
    const id = created.ok ? created.data.id : "";
    expect((await call(owner, "set_document_snippets", { documentId: doc, snippets: [id] })).error).toMatch(/not found/);
    expect((await snippets.setDocumentSnippetsForOwner(owner, doc, [id])).ok).toBe(false);
  });

  it("enforces the per-document limit and rejects repeats", async () => {
    expect((await snippets.setDocumentSnippetsForOwner(owner, doc, [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()])).ok)
      .toBe(false);
    const [first] = await snippets.listSnippetsForUser(owner);
    const repeated = await snippets.setDocumentSnippetsForOwner(owner, doc, [first.id, first.id]);
    expect(repeated).toMatchObject({ ok: false, message: expect.stringMatching(/more than once/) });
  });

  it("opens the long guide with its sections, and serves one or several", async () => {
    const opening = await call(owner, "get_snippet_guide", {});
    expect(opening.data?.text).toMatch(/# CSS snippets[\s\S]*- The class contract \(/);
    expect(opening.data?.text).not.toMatch(/vault-md-h1/);
    const two = await call(owner, "get_snippet_guide", { section: ["Limits", "Recipes"] });
    expect(two.data?.text).toMatch(/## Limits[\s\S]*## Recipes/);
    // Its own title is all of it.
    const whole = await call(owner, "get_snippet_guide", { section: "CSS snippets" });
    expect(whole.data?.text).toMatch(/## Troubleshooting/);
    const section = await call(owner, "get_snippet_guide", { section: "The class contract" });
    expect(section.data?.text).toMatch(/vault-md-h1/);
    expect(section.data?.text).not.toMatch(/## Examples gallery/);
    expect((await call(owner, "get_snippet_guide", { section: "No such heading" })).error).toMatch(/No section/);
  });

  it("registers on a real MCP server: schemas list and validate", async () => {
    const { McpServer } = await import("@modelcontextprotocol/sdk/server/mcp.js");
    const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
    const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
    const { registerVaultSnippetTools } = await import("@/lib/mcp/snippet-tools");

    const server = new McpServer({ name: "test", version: "0" });
    registerVaultSnippetTools(server);
    const mcp = new Client({ name: "test", version: "0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), mcp.connect(clientSide)]);

    const { tools: listed } = await mcp.listTools();
    expect(listed.map((tool) => tool.name).sort()).toEqual([
      "create_snippet",
      "get_snippet_guide",
      "list_snippets",
      "read_snippet",
      "set_document_snippets",
      "update_snippet",
    ]);
    const guide = await mcp.callTool({ name: "get_snippet_guide", arguments: { section: "Limits" } });
    expect(guide.isError).toBeFalsy();
    // Input validation runs before the handler: a bad id never reaches it.
    const bad = await mcp.callTool({ name: "list_snippets", arguments: { documentId: "nope" } });
    expect(bad.isError).toBe(true);
    await mcp.close();
  });
});
