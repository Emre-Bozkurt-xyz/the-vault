import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The live-update bus against a real Postgres (docs/29_LIVE_UPDATES_PLAN.md):
 * every way a user can see a document or folder puts them in its audience,
 * strangers stay out, and a published notice reaches the right subscribers
 * through a real LISTEN. Throwaway users, cascaded away afterwards.
 *
 *   TEST_DATABASE_URL=postgres://vault:vault@localhost:5432/vault npx vitest run server/live-events
 */

const databaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)("live events (database)", () => {
  type Db = typeof import("@/db");
  let db: Db["db"];
  let client: Db["client"];
  let schema: typeof import("@/db/schema");
  let orm: typeof import("drizzle-orm");
  let audience: typeof import("@/server/live-audience");
  let events: typeof import("@/server/live-events");

  const owner = randomUUID();
  const docMember = randomUUID();
  const folderMember = randomUUID();
  const subfolderMember = randomUUID();
  const groupMember = randomUUID();
  const stranger = randomUUID();
  const userIds = [owner, docMember, folderMember, subfolderMember, groupMember, stranger];

  let parentFolder: string;
  let childFolder: string;
  let docInChild: string;
  let groupDoc: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = databaseUrl;
    ({ db, client } = await import("@/db"));
    schema = await import("@/db/schema");
    orm = await import("drizzle-orm");
    audience = await import("@/server/live-audience");
    events = await import("@/server/live-events");

    await db.insert(schema.users).values(userIds.map((id, n) => ({ id, name: `Live events user ${n}` })));
    [{ id: parentFolder }] = await db
      .insert(schema.folders)
      .values({ ownerId: owner, name: "Live parent" })
      .returning({ id: schema.folders.id });
    [{ id: childFolder }] = await db
      .insert(schema.folders)
      .values({ ownerId: owner, name: "Live child", parentId: parentFolder })
      .returning({ id: schema.folders.id });
    await db.insert(schema.folderPermissions).values([
      { folderId: parentFolder, userId: folderMember, role: "viewer" },
      { folderId: childFolder, userId: subfolderMember, role: "editor" },
    ]);
    [{ id: docInChild }] = await db
      .insert(schema.documents)
      .values({ ownerId: owner, title: "Live doc", folderId: childFolder })
      .returning({ id: schema.documents.id });
    await db.insert(schema.documentPermissions).values({ documentId: docInChild, userId: docMember, role: "viewer" });

    const [group] = await db
      .insert(schema.groups)
      .values({ name: "Live events test group" })
      .returning({ id: schema.groups.id });
    [{ id: groupDoc }] = await db
      .insert(schema.documents)
      .values({ ownerId: owner, title: "Live group doc", owningGroupId: group.id })
      .returning({ id: schema.documents.id });
    await db.insert(schema.groupMembers).values({ groupId: group.id, userId: groupMember });
  });

  afterAll(async () => {
    if (!db) return;
    await db.delete(schema.groups).where(orm.like(schema.groups.name, "Live events test%"));
    await db.delete(schema.users).where(orm.inArray(schema.users.id, userIds));
    await client.end();
  });

  it("a document's audience: owner, direct share, every ancestor folder share", async () => {
    const users = await audience.documentAudience([docInChild]);
    expect(new Set(users)).toEqual(new Set([owner, docMember, folderMember, subfolderMember]));
  });

  it("an owning group's members hear about its documents", async () => {
    expect(new Set(await audience.documentAudience([groupDoc]))).toEqual(new Set([owner, groupMember]));
  });

  it("a folder's audience reaches up its chain and down its subtree", async () => {
    // The parent: its own share, plus everyone who sees something beneath it.
    expect(new Set(await audience.folderAudience([parentFolder]))).toEqual(
      new Set([owner, folderMember, subfolderMember, docMember]),
    );
    // The child: the parent's share inherits down to it.
    expect(new Set(await audience.folderAudience([childFolder]))).toEqual(
      new Set([owner, folderMember, subfolderMember, docMember]),
    );
  });

  it("resolution is limited to the connected candidates and ignores junk ids", async () => {
    expect(await audience.resolveLiveAudience("docs", [docInChild, "not-a-uuid"], [stranger, docMember])).toEqual([
      docMember,
    ]);
    expect(await audience.resolveLiveAudience("tasks", [docInChild], [docMember, owner])).toEqual([owner]);
    // Snippet CSS reaches every reader of the document, as `docs` does.
    expect(new Set(await audience.resolveLiveAudience("styles", [docInChild], [docMember, folderMember, stranger])))
      .toEqual(new Set([docMember, folderMember]));
    expect(await audience.resolveLiveAudience("friends", [docInChild], [owner])).toEqual([]);
  });

  it("a deleted document still reaches the users who could see it", async () => {
    await db.update(schema.documents).set({ deletedAt: new Date() }).where(orm.eq(schema.documents.id, groupDoc));
    expect(new Set(await audience.documentAudience([groupDoc]))).toEqual(new Set([owner, groupMember]));
  });

  it("a published notice reaches the audience and explicit users, nobody else", async () => {
    const received = new Map<string, unknown[]>();
    const offs = [owner, docMember, stranger].map((userId) =>
      events.subscribeToLiveEvents(userId, (notice) => {
        received.set(userId, [...(received.get(userId) ?? []), notice]);
      }),
    );
    // Wait until the LISTEN is in place before publishing.
    await (globalThis as { __vaultLiveEvents?: { listening: Promise<unknown> } }).__vaultLiveEvents?.listening;

    await events.publishLiveEvent({ topic: "docs", ids: [docInChild] });
    await events.publishLiveEvent({ topic: "settings", users: [stranger] });

    await expect.poll(() => received.get(stranger)?.length ?? 0, { timeout: 5000 }).toBe(1);
    await expect.poll(() => received.get(docMember)?.length ?? 0, { timeout: 5000 }).toBe(1);
    expect(received.get(owner)).toEqual([{ topic: "docs", ids: [docInChild] }]);
    expect(received.get(stranger)).toEqual([{ topic: "settings", ids: null }]);
    for (const off of offs) off();
  });
});
