import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * `documents.create` for extension actions against a real Postgres: a folder
 * named by path resolves only among folders the user can see and must be one
 * they can add to, and `inTemplate` places the content at the folder
 * template's cursor (docs/32_KITCHEN_PLAN.md, "Save this recipe").
 *
 *   TEST_DATABASE_URL=postgres://vault:vault@localhost:5432/vault npx vitest run server/extension-documents-create
 */

vi.mock("@/auth", () => ({ auth: async () => null }));

const databaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)("documents.create for extensions (database)", () => {
  type Db = typeof import("@/db");
  let db: Db["db"];
  let client: Db["client"];
  let schema: typeof import("@/db/schema");
  let orm: typeof import("drizzle-orm");
  let documentsData: typeof import("@/server/documents-data");
  let extensionDocuments: typeof import("@/server/extension-documents");

  const owner = randomUUID();
  const viewer = randomUUID();
  const stranger = randomUUID();
  const userIds = [owner, viewer, stranger];
  let food: string;
  let mains: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = databaseUrl;
    ({ db, client } = await import("@/db"));
    schema = await import("@/db/schema");
    orm = await import("drizzle-orm");
    documentsData = await import("@/server/documents-data");
    extensionDocuments = await import("@/server/extension-documents");

    await db.insert(schema.users).values(userIds.map((id, n) => ({ id, name: `Create user ${n}` })));
    [{ id: food }] = await db
      .insert(schema.folders)
      .values({ ownerId: owner, name: "Create food" })
      .returning({ id: schema.folders.id });
    [{ id: mains }] = await db
      .insert(schema.folders)
      .values({ ownerId: owner, name: "Mains", parentId: food })
      .returning({ id: schema.folders.id });
    await documentsData.createDocumentForUser(owner, {
      title: ".template",
      folderId: food,
      markdown: "[[Back to Food]]\n{{cursor}}",
    });
    await db.insert(schema.folderPermissions).values({ folderId: food, userId: viewer, role: "viewer" });
  });

  afterAll(async () => {
    if (!db) return;
    await db.delete(schema.documents).where(orm.inArray(schema.documents.ownerId, userIds));
    await db.delete(schema.folders).where(orm.inArray(schema.folders.ownerId, userIds));
    await db.delete(schema.users).where(orm.inArray(schema.users.id, userIds));
    await client.end();
  });

  const markdownOf = async (id: string) =>
    (await db.select({ markdown: schema.documents.markdown }).from(schema.documents).where(orm.eq(schema.documents.id, id)))[0]
      ?.markdown;

  it("files by path inside the inherited template", async () => {
    const created = await extensionDocuments.createDocumentForUser(owner, {
      title: "Stew",
      markdown: "## Ingredients\n- 1 onion",
      folder: "Create food/Mains",
      inTemplate: true,
    });
    expect(created.path).toBe("Create food/Mains/Stew");
    const [row] = await db.select({ folderId: schema.documents.folderId }).from(schema.documents).where(orm.eq(schema.documents.id, created.documentId));
    expect(row.folderId).toBe(mains);
    expect(await markdownOf(created.documentId)).toBe("[[Back to Food]]\n\n## Ingredients\n- 1 onion\n");
  });

  it("keeps the text as given without inTemplate, and by folder id", async () => {
    const created = await extensionDocuments.createDocumentForUser(owner, { title: "Plain", markdown: "Body", folder: mains });
    expect(await markdownOf(created.documentId)).toBe("Body");
  });

  it("refuses a folder the user can only view, or cannot see", async () => {
    await expect(
      extensionDocuments.createDocumentForUser(viewer, { title: "Nope", markdown: "x", folder: "Create food" }),
    ).rejects.toThrow("You cannot add documents to that folder.");
    await expect(
      extensionDocuments.createDocumentForUser(stranger, { title: "Nope", markdown: "x", folder: "Create food/Mains" }),
    ).rejects.toThrow();
    await expect(
      extensionDocuments.createDocumentForUser(stranger, { title: "Nope", markdown: "x", folder: mains }),
    ).rejects.toThrow();
    const strays = await db.select({ id: schema.documents.id }).from(schema.documents).where(orm.eq(schema.documents.title, "Nope"));
    expect(strays).toEqual([]);
  });
});
