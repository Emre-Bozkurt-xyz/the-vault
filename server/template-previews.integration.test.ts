import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Template-card skeletons against a real Postgres
 * (docs/31_FOLDER_TEMPLATES_PLAN.md §3): shapes for the documents the user can
 * read, nothing at all (not an error) for a private, deleted or missing one,
 * and never any document text. Throwaway users, cascaded away afterwards.
 *
 *   TEST_DATABASE_URL=postgres://vault:vault@localhost:5432/vault npx vitest run server/template-previews
 */

vi.mock("@/auth", () => ({ auth: async () => null }));

const databaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)("template previews (database)", () => {
  type Db = typeof import("@/db");
  let db: Db["db"];
  let client: Db["client"];
  let schema: typeof import("@/db/schema");
  let orm: typeof import("drizzle-orm");
  let previews: typeof import("@/server/template-previews-data");

  const owner = randomUUID();
  const reader = randomUUID();
  const stranger = randomUUID();
  const userIds = [owner, reader, stranger];

  let shared: string;
  let secret: string;
  let board: string;
  let deleted: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = databaseUrl;
    ({ db, client } = await import("@/db"));
    schema = await import("@/db/schema");
    orm = await import("drizzle-orm");
    previews = await import("@/server/template-previews-data");
    const documentsData = await import("@/server/documents-data");

    await db.insert(schema.users).values(userIds.map((id, n) => ({ id, name: `Template preview user ${n}` })));
    const make = async (title: string, markdown: string) =>
      (await documentsData.createDocumentForUser(owner, { title, markdown })).id;
    shared = await make("Shared", "# Heading\n- [ ] one\n- [ ] two\n");
    secret = await make("Secret", "SecretPlans\n");
    board = await make("Board", "---\nview: board\n---\n## A\n## B\n## C\n## D\n## E\n");
    deleted = await make("Deleted", "- gone\n");
    await db.insert(schema.documentPermissions).values({ documentId: shared, userId: reader, role: "viewer" });
    await db.update(schema.documents).set({ deletedAt: new Date() }).where(orm.eq(schema.documents.id, deleted));
  });

  afterAll(async () => {
    if (!db) return;
    await db.delete(schema.documents).where(orm.inArray(schema.documents.ownerId, userIds));
    await db.delete(schema.users).where(orm.inArray(schema.users.id, userIds));
    await client.end();
  });

  it("gives the owner a shape for every live document of theirs", async () => {
    const result = await previews.templateSkeletonsForUser(owner, [shared, secret, board, deleted, randomUUID()]);
    expect(Object.keys(result).sort()).toEqual([shared, secret, board].sort());
    expect(result[shared]).toMatchObject({ kind: "rows" });
    expect(result[board]).toEqual({ kind: "columns", count: 4 });
  });

  it("gives a reader only what is shared with them", async () => {
    const result = await previews.templateSkeletonsForUser(reader, [shared, secret, board]);
    expect(Object.keys(result)).toEqual([shared]);
  });

  it("gives a stranger nothing, and no document text ever", async () => {
    expect(await previews.templateSkeletonsForUser(stranger, [shared, secret, board])).toEqual({});
    const result = await previews.templateSkeletonsForUser(owner, [secret]);
    expect(JSON.stringify(result)).not.toContain("SecretPlans");
  });
});
