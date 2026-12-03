import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The collaboration server's edit rule (`scripts/collab-access.mjs`, used on
 * connect and re-checked during a session; docs/28_COLLAB_HARDENING_PLAN.md)
 * against a real Postgres: every way to gain edit access, and every way to
 * lose it. Throwaway users, cascaded away afterwards.
 *
 *   TEST_DATABASE_URL=postgres://vault:vault@localhost:5432/vault npx vitest run server/collab-access
 */

const databaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)("collab edit access (database)", () => {
  type Db = typeof import("@/db");
  let db: Db["db"];
  let client: Db["client"];
  let schema: typeof import("@/db/schema");
  let orm: typeof import("drizzle-orm");
  let checkEditAccess: (typeof import("../scripts/collab-access.mjs"))["checkEditAccess"];

  const owner = randomUUID();
  const member = randomUUID();
  const stranger = randomUUID();
  const userIds = [owner, member, stranger];

  beforeAll(async () => {
    process.env.DATABASE_URL = databaseUrl;
    ({ db, client } = await import("@/db"));
    schema = await import("@/db/schema");
    orm = await import("drizzle-orm");
    ({ checkEditAccess } = await import("../scripts/collab-access.mjs"));
    await db.insert(schema.users).values([
      { id: owner, name: "Collab access owner" },
      { id: member, name: "Collab access member" },
      { id: stranger, name: "Collab access stranger" },
    ]);
  });

  afterAll(async () => {
    if (!db) return;
    await db.delete(schema.groups).where(orm.like(schema.groups.name, "Collab access test%"));
    await db.delete(schema.users).where(orm.inArray(schema.users.id, userIds));
    await client.end();
  });

  async function newDocument(extra: Record<string, unknown> = {}) {
    const [row] = await db
      .insert(schema.documents)
      .values({ ownerId: owner, title: "Collab access test", ...extra })
      .returning({ id: schema.documents.id });
    return row.id;
  }

  const access = (documentId: string, userId: string, shareLinkId: string | null = null) =>
    checkEditAccess(client, { documentId, userId, shareLinkId });

  it("owner yes, stranger no", async () => {
    const doc = await newDocument();
    expect(await access(doc, owner)).toBe("ok");
    expect(await access(doc, stranger)).toBe("forbidden");
  });

  it("a member's editor permission, then removing or downgrading it", async () => {
    const doc = await newDocument();
    await db.insert(schema.documentPermissions).values({ documentId: doc, userId: member, role: "editor" });
    expect(await access(doc, member)).toBe("ok");

    await db
      .update(schema.documentPermissions)
      .set({ role: "viewer" })
      .where(orm.and(orm.eq(schema.documentPermissions.documentId, doc), orm.eq(schema.documentPermissions.userId, member)));
    expect(await access(doc, member)).toBe("forbidden");

    await db
      .delete(schema.documentPermissions)
      .where(orm.eq(schema.documentPermissions.documentId, doc));
    expect(await access(doc, member)).toBe("forbidden");
  });

  it("a members-only editor share link, then disabling or expiring it", async () => {
    const doc = await newDocument();
    const [link] = await db
      .insert(schema.documentShareLinks)
      .values({ documentId: doc, tokenHash: randomUUID(), scope: "members", role: "editor", enabled: 1, createdBy: owner })
      .returning({ id: schema.documentShareLinks.id });
    expect(await access(doc, stranger, link.id)).toBe("ok");
    expect(await access(doc, stranger)).toBe("forbidden");

    await db
      .update(schema.documentShareLinks)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(orm.eq(schema.documentShareLinks.id, link.id));
    expect(await access(doc, stranger, link.id)).toBe("forbidden");

    await db
      .update(schema.documentShareLinks)
      .set({ expiresAt: null, enabled: 0 })
      .where(orm.eq(schema.documentShareLinks.id, link.id));
    expect(await access(doc, stranger, link.id)).toBe("forbidden");
  });

  it("folder-inherited access through an ancestor, then moving out or deleting the folder", async () => {
    const [parent] = await db
      .insert(schema.folders)
      .values({ ownerId: owner, name: "Collab access test parent" })
      .returning({ id: schema.folders.id });
    const [child] = await db
      .insert(schema.folders)
      .values({ ownerId: owner, name: "Collab access test child", parentId: parent.id })
      .returning({ id: schema.folders.id });
    await db.insert(schema.folderPermissions).values({ folderId: parent.id, userId: member, role: "editor" });
    const doc = await newDocument({ folderId: child.id });
    expect(await access(doc, member)).toBe("ok");

    await db.update(schema.documents).set({ folderId: null }).where(orm.eq(schema.documents.id, doc));
    expect(await access(doc, member)).toBe("forbidden");

    await db.update(schema.documents).set({ folderId: child.id }).where(orm.eq(schema.documents.id, doc));
    await db.update(schema.folders).set({ deletedAt: new Date() }).where(orm.eq(schema.folders.id, parent.id));
    expect(await access(doc, member)).toBe("forbidden");
  });

  it("owning-group membership, then leaving the group", async () => {
    const [group] = await db
      .insert(schema.groups)
      .values({ name: "Collab access test group" })
      .returning({ id: schema.groups.id });
    const doc = await newDocument({ owningGroupId: group.id });
    await db.insert(schema.groupMembers).values({ groupId: group.id, userId: member });
    expect(await access(doc, member)).toBe("ok");

    await db.delete(schema.groupMembers).where(orm.eq(schema.groupMembers.groupId, group.id));
    expect(await access(doc, member)).toBe("forbidden");
  });

  it("a deleted document and a banned user are refused, even for the owner", async () => {
    const doc = await newDocument();
    await db.update(schema.documents).set({ deletedAt: new Date() }).where(orm.eq(schema.documents.id, doc));
    expect(await access(doc, owner)).toBe("deleted");
    expect(await access(randomUUID(), owner)).toBe("deleted");

    const live = await newDocument();
    await db.update(schema.users).set({ bannedAt: new Date() }).where(orm.eq(schema.users.id, owner));
    expect(await access(live, owner)).toBe("banned");
    // A ban that has run out no longer counts.
    await db
      .update(schema.users)
      .set({ bannedUntil: new Date(Date.now() - 1000) })
      .where(orm.eq(schema.users.id, owner));
    expect(await access(live, owner)).toBe("ok");
    await db.update(schema.users).set({ bannedAt: null, bannedUntil: null }).where(orm.eq(schema.users.id, owner));

    expect(await access(live, randomUUID())).toBe("banned");
  });
});
