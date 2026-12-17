import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ZodObject } from "zod";

/**
 * The MCP document tools against a real Postgres, as the owner, someone a
 * document is shared with, and a stranger: documents addressed by path, long
 * ones read in parts, and listings that say only what is unusual.
 *
 *   TEST_DATABASE_URL=postgres://vault:vault@localhost:5432/vault npx vitest run server/mcp-documents
 */

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/auth", () => ({ auth: async () => null }));

const databaseUrl = process.env.TEST_DATABASE_URL;

type ToolResult = { content: { type: string; text?: string }[]; isError?: boolean };
type Handler = (args: unknown, extra: unknown) => Promise<ToolResult>;

describe.skipIf(!databaseUrl)("MCP document tools (database)", () => {
  let db: (typeof import("@/db"))["db"];
  let client: (typeof import("@/db"))["client"];
  let schema: typeof import("@/db/schema");
  let orm: typeof import("drizzle-orm");
  const tools = new Map<string, { inputSchema: ZodObject; handler: Handler }>();

  const owner = randomUUID();
  const reader = randomUUID();
  const stranger = randomUUID();
  const people = [owner, reader, stranger];
  const ids: Record<string, string> = {};

  /** Calls a tool as the server does: input parsed, defaults filled in. */
  async function call(userId: string, name: string, args: Record<string, unknown> = {}) {
    const tool = tools.get(name)!;
    const input = tool.inputSchema.parse(args);
    const result = await tool.handler(input, { authInfo: { extra: { userId } } });
    const first = result.content[0]?.text ?? "";
    return {
      error: result.isError ? first : null,
      data: result.isError || !first.startsWith("{") ? null : JSON.parse(first),
      text: first,
      body: result.content[1]?.text,
    };
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = databaseUrl;
    ({ db, client } = await import("@/db"));
    schema = await import("@/db/schema");
    orm = await import("drizzle-orm");
    const { registerVaultTools } = await import("@/lib/mcp/register");
    registerVaultTools({
      registerTool: (name: string, config: { inputSchema: ZodObject }, handler: Handler) =>
        tools.set(name, { inputSchema: config.inputSchema, handler }),
    } as never);

    await db
      .insert(schema.users)
      .values(people.map((id, n) => ({ id, name: `MCP person ${n}`, email: `${id}@example.test` })));
    const folder = async (name: string, parentId: string | null = null) => {
      const [row] = await db
        .insert(schema.folders)
        .values({ ownerId: owner, name, parentId })
        .returning({ id: schema.folders.id });
      return row!.id;
    };
    const courses = await folder("Courses");
    const cs101 = await folder("CS101", courses);
    const cs102 = await folder("CS102", courses);
    const document = async (key: string, title: string, folderId: string | null, markdown: string) => {
      const [row] = await db
        .insert(schema.documents)
        .values({ ownerId: owner, title, folderId, markdown })
        .returning({ id: schema.documents.id });
      ids[key] = row!.id;
    };
    const section = (n: number) => `## Part ${n}\n\n${`Words of part ${n}. `.repeat(400)}`;
    await document("todo101", "Todo", cs101, "# Todo\n\n- [ ] Read chapter one\n- [x] Enrol");
    await document("todo102", "Todo", cs102, `See [[doc:${"0".repeat(8)}-0000-4000-8000-000000000000|gone]]`);
    await document("twinA", "Twin", cs102, "first");
    await document("twinB", "Twin", cs102, "second");
    await document("long", "Long", null, ["# Long", section(1), section(2), section(3), section(4), section(5)].join("\n\n"));
    await document("links", "Links", null, `To [[doc:${ids.todo101}|the todo]] and [[Long]].`);
    await db.insert(schema.documentPermissions).values({ documentId: ids.todo101!, userId: reader, role: "viewer" });
    await db.insert(schema.documentVersions).values({
      documentId: ids.todo101!,
      createdBy: owner,
      title: "Todo",
      markdown: "# Todo\n\nbefore",
      reason: "assistant",
    });
  }, 60_000);

  afterAll(async () => {
    if (!db) return;
    await db.delete(schema.users).where(orm.inArray(schema.users.id, people));
    await client.end();
  });

  it("reads a document by path, id or link", async () => {
    for (const documentId of ["Courses/CS101/Todo", "courses/cs101/todo", ids.todo101, `[[doc:${ids.todo101}|Todo]]`]) {
      const read = await call(owner, "read_document", { documentId });
      expect(read.data).toMatchObject({ id: ids.todo101, path: "Courses/CS101/Todo", lines: 4 });
      expect(read.body).toBe("# Todo\n\n- [ ] Read chapter one\n- [x] Enrol");
    }
  });

  it("refuses a path that is not exact, or that two documents share", async () => {
    expect((await call(owner, "read_document", { documentId: "Todo" })).error).toMatch(/not found/);
    const twins = await call(owner, "read_document", { documentId: "Courses/CS102/Twin" });
    expect(twins.error).toContain(ids.twinA);
    expect(twins.error).toContain(ids.twinB);
  });

  it("finds a path only among what that person can open", async () => {
    // The folder is not shared, so the reader sees the document at the root.
    expect((await call(reader, "read_document", { documentId: "Todo" })).data).toMatchObject({
      id: ids.todo101,
      path: "Todo",
      canEdit: false,
    });
    expect((await call(reader, "read_document", { documentId: "Courses/CS101/Todo" })).error).toMatch(/not found/);

    const byPath = await call(stranger, "read_document", { documentId: "Courses/CS101/Todo" });
    const madeUp = await call(stranger, "read_document", { documentId: "Courses/CS101/Nope" });
    expect(byPath.error?.replace("Todo", "Nope")).toBe(madeUp.error);
    expect((await call(stranger, "read_document", { documentId: ids.todo101 })).error).toMatch(/not found/);
    expect((await call(stranger, "delete_document", { documentId: "Courses/CS101/Todo" })).error).toMatch(/not found/);
    expect((await call(reader, "delete_document", { documentId: "Todo" })).error).toMatch(/not its owner/);
  });

  it("gives a long document in parts that add up to it", async () => {
    const whole = await call(owner, "read_document", { documentId: "Long", maxChars: 400_000 });
    expect(whole.data).not.toHaveProperty("rest");
    expect(whole.body!.length).toBeGreaterThan(30_000);

    const first = await call(owner, "read_document", { documentId: "Long" });
    expect(first.body!.length).toBeLessThanOrEqual(24_000);
    expect(first.data.rest.headings).toEqual(
      expect.arrayContaining([expect.stringMatching(/^\d+ ## Part 5$/)]),
    );
    const second = await call(owner, "read_document", { documentId: "Long", startLine: first.data.rest.startLine });
    expect(second.data).not.toHaveProperty("rest");
    expect(`${first.body}\n${second.body}`).toBe(whole.body);

    const part = await call(owner, "read_document", { documentId: "Long", heading: "Part 3" });
    expect(part.body).toMatch(/^## Part 3\n/);
    expect(part.body).not.toContain("Part 4");
    expect((await call(owner, "read_document", { documentId: "Long", heading: "Part 9" })).error).toContain("## Part 5");
  });

  it("gives links only where the text has no id for them", async () => {
    const read = await call(owner, "read_document", { documentId: "Links" });
    expect(read.data.links).toEqual({ outbound: [{ id: ids.long, path: "Long" }] });
    const outline = await call(owner, "get_outline", { documentId: "Links" });
    expect(outline.data.links.outbound.map((link: { id: string }) => link.id)).toEqual([ids.todo101, ids.long]);
    const target = await call(owner, "read_document", { documentId: "Courses/CS101/Todo" });
    expect(target.data.links.backlinks).toEqual([{ id: ids.links, path: "Links" }]);
  });

  it("lists folders by path, with ids only for documents that share one", async () => {
    expect((await call(owner, "list_folders")).data).toEqual({
      folders: [
        { path: "Courses", documents: 0 },
        { path: "Courses/CS101", documents: 1 },
        { path: "Courses/CS102", documents: 3 },
      ],
      root: { documents: 2 },
    });
    const tree = await call(owner, "list_folders", { includeDocuments: true, folder: "Courses/CS102" });
    expect(tree.data.folders).toHaveLength(1);
    expect(tree.data.folders[0].titles).toEqual(
      expect.arrayContaining(["Todo", { title: "Twin", id: ids.twinA }, { title: "Twin", id: ids.twinB }]),
    );
  });

  it("says in a listing only what is unusual", async () => {
    const mine = await call(owner, "list_documents", { folder: "Courses/CS101" });
    expect(mine.data).toEqual({
      total: 1,
      documents: [{ id: ids.todo101, path: "Courses/CS101/Todo", updated: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\dZ$/) }],
    });
    const shared = await call(reader, "list_documents");
    expect(shared.data.documents[0]).toMatchObject({ role: "viewer" });
    const paged = await call(owner, "list_documents", { limit: 4 });
    expect(paged.data).toMatchObject({ total: 6, nextOffset: 4 });
    expect((await call(owner, "list_documents", { limit: 4, offset: 4 })).data).not.toHaveProperty("nextOffset");
  });

  it("searches with matching lines, and says what a partial match lacks", async () => {
    const found = await call(owner, "search_documents", { query: "chapter zebra" });
    expect(found.data).toMatchObject({
      total: 1,
      matchingEveryWord: 0,
      matches: [{ path: "Courses/CS101/Todo", missed: ["zebra"], hits: ["3: - [ ] Read chapter one"] }],
    });
  });

  it("shows a version without anyone's email", async () => {
    const listed = await call(owner, "list_versions", { documentId: "Courses/CS101/Todo" });
    expect(listed.data.versions).toHaveLength(1);
    expect(listed.data.versions[0]).toMatchObject({ by: "MCP person 0", reason: "assistant", opening: "# Todo before" });
    expect(listed.text).not.toContain("@example.test");
    const version = await call(owner, "read_version", {
      documentId: "Courses/CS101/Todo",
      versionId: listed.data.versions[0].id,
    });
    expect(version.body).toBe("# Todo\n\nbefore");
    expect(version.text).not.toContain("@example.test");
    expect((await call(owner, "read_version", { documentId: ids.todo101, versionId: "nope" })).error).toMatch(/not found/);
    expect((await call(reader, "list_versions", { documentId: "Todo" })).data.versions).toEqual([]);
  });

  it("keeps a tag of two words as one tag, and gives the new path after a move or rename", async () => {
    const { tagsFromList } = await import("@/lib/mcp/inputs");
    expect(tagsFromList(["to read", "mcp-test", " Done "])).toEqual(["to_read", "mcp_test", "done"]);

    const moved = await call(owner, "move_document", { documentId: "Links", folder: "courses/cs101" });
    expect(moved.data).toEqual({ ok: true, path: "Courses/CS101/Links" });
    const renamed = await call(owner, "update_document", { documentId: "Courses/CS101/Links", title: "Where to" });
    expect(renamed.data).toMatchObject({ updated: ["title"], path: "Courses/CS101/Where to" });
    expect((await call(reader, "move_document", { documentId: "Todo", folder: null })).error).toMatch(/cannot edit/);
  });

  it("creates a document from a path, and refuses arguments it does not have", async () => {
    const made = await call(owner, "create_document", { path: "courses/CS102/Reading list", markdown: "- Knuth" });
    expect(made.data).toMatchObject({ ok: true, path: "Courses/CS102/Reading list" });
    const linked = await call(owner, "create_document", { path: "Linked", markdown: "See [[Courses/CS101/Todo]]." });
    expect(linked.data.linkWarnings).toEqual([expect.stringContaining(`[[doc:${ids.todo101}|Todo]]`)]);
    await call(owner, "create_document", { path: "Courses/CS102/.template", markdown: "# {{title}}" });
    const folders = (await call(owner, "list_folders", { folder: "Courses" })).data.folders;
    expect(folders.filter((folder: { template?: boolean }) => folder.template).map((folder: { path: string }) => folder.path)).toEqual(["Courses/CS102"]);
    expect((await call(owner, "create_document", { path: "Nowhere/Todo" })).error).toMatch(/Nowhere/);
    expect((await call(owner, "create_document", { path: "A", title: "B" })).error).toMatch(/either path/);
    await expect(call(owner, "create_document", { name: "Oops" })).rejects.toThrow(/name/);
    await expect(call(owner, "read_document", { documentId: "Long", lines: 5 })).rejects.toThrow(/lines/);
  });

  it("runs an extension action with short rows, and explains a bad input", async () => {
    await db
      .insert(schema.userExtensionSettings)
      .values({ userId: owner, extensionId: "vault.tasks", enabled: true });
    const listed = await call(owner, "run_extension_action", {
      actionId: "vault.tasks.listTasks",
      input: { folder: "Courses" },
    });
    expect(listed.data.data.tasks).toEqual([
      { documentId: ids.todo101, ordinal: 0, path: "Courses/CS101/Todo", heading: "Todo", text: "Read chapter one" },
    ]);
    const wrong = await call(owner, "run_extension_action", {
      actionId: "vault.tasks.setTaskStatus",
      input: { status: "finished" },
    });
    expect(wrong.error).toMatch(/Expected input: \{ documentId: string/);
  });

  it("lists the guides and reads one", async () => {
    expect((await call(owner, "read_guide")).text).toMatch(/For agents: writing-notes[\s\S]*callouts/);
    // Whole, in one read: it is asked for before the first write.
    expect((await call(owner, "read_guide", { guide: "writing-notes" })).text).toMatch(/^# Writing notes[\s\S]*## Before you finish/);
    expect((await call(owner, "read_guide", { guide: "Callouts" })).text).toMatch(/^# Callouts/);
    expect((await call(owner, "read_guide", { guide: "nope" })).error).toMatch(/There are: .*callouts/);
    expect((await call(owner, "read_guide", { guide: "callouts", section: "Fold markers" })).text).toMatch(/^## Fold markers/);
  });
});
