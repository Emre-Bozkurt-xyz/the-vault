import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * The live file tree's server side against a real Postgres
 * (docs/29_LIVE_UPDATES_PLAN.md §2.5): `/api/workspace/items` returns exactly
 * what the whole tree would hold for those ids — for the owner, a direct
 * share, a folder share and a stranger — and a write that takes a document
 * away tells the user who lost it. Throwaway users, cascaded away afterwards.
 *
 *   TEST_DATABASE_URL=postgres://vault:vault@localhost:5432/vault npx vitest run server/workspace-tree
 */

// `server/assets` (reached through the documents data layer) reads the
// session through Auth.js; nothing here needs it.
vi.mock("@/auth", () => ({ auth: async () => null }));

const databaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)("workspace tree items (database)", () => {
  type Db = typeof import("@/db");
  let db: Db["db"];
  let client: Db["client"];
  let schema: typeof import("@/db/schema");
  let orm: typeof import("drizzle-orm");
  let tree: typeof import("@/server/workspace-tree");
  let documentsData: typeof import("@/server/documents-data");
  let foldersData: typeof import("@/server/folders-data");
  let events: typeof import("@/server/live-events");

  const owner = randomUUID();
  const docMember = randomUUID();
  const folderMember = randomUUID();
  const stranger = randomUUID();
  const userIds = [owner, docMember, folderMember, stranger];

  let folder: string;
  let privateFolder: string;
  let filedDoc: string;
  let looseDoc: string;
  let foreignDoc: string;
  let binnedDoc: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = databaseUrl;
    ({ db, client } = await import("@/db"));
    schema = await import("@/db/schema");
    orm = await import("drizzle-orm");
    tree = await import("@/server/workspace-tree");
    documentsData = await import("@/server/documents-data");
    foldersData = await import("@/server/folders-data");
    events = await import("@/server/live-events");

    await db.insert(schema.users).values(userIds.map((id, n) => ({ id, name: `Tree items user ${n}` })));
    [{ id: folder }, { id: privateFolder }] = await db
      .insert(schema.folders)
      .values([
        { ownerId: owner, name: "Tree shared" },
        { ownerId: owner, name: "Tree private" },
      ])
      .returning({ id: schema.folders.id });
    await db.insert(schema.folderPermissions).values({ folderId: folder, userId: folderMember, role: "editor" });

    filedDoc = (await documentsData.createDocumentForUser(owner, { title: "Filed", folderId: folder })).id;
    looseDoc = (await documentsData.createDocumentForUser(owner, { title: "Loose" })).id;
    binnedDoc = (await documentsData.createDocumentForUser(owner, { title: "Binned" })).id;
    // A folder editor files their own document into the owner's folder.
    foreignDoc = (await documentsData.createDocumentForUser(folderMember, { title: "Foreign", folderId: folder })).id;
    await db.insert(schema.documentPermissions).values({ documentId: looseDoc, userId: docMember, role: "viewer" });
    expect(await documentsData.archiveDocumentForUser(owner, binnedDoc)).toBe(true);
  });

  afterAll(async () => {
    if (!db) return;
    await db.delete(schema.documents).where(orm.inArray(schema.documents.ownerId, userIds));
    await db.delete(schema.folders).where(orm.inArray(schema.folders.ownerId, userIds));
    await db.delete(schema.users).where(orm.inArray(schema.users.id, userIds));
    await client.end();
  });

  const everyId = () => ({
    documentIds: [filedDoc, looseDoc, foreignDoc, binnedDoc, randomUUID()],
    folderIds: [folder, privateFolder, randomUUID()],
  });

  const idsOf = (items: { id: string }[]) => items.map((item) => item.id).sort();

  it("gives the owner their documents, the foreign one in their folder, their Bin and folders", async () => {
    const items = await tree.loadWorkspaceTreeItems(owner, everyId());
    expect(idsOf(items.owned)).toEqual([filedDoc, looseDoc, foreignDoc].sort());
    expect(items.owned.find((doc) => doc.id === foreignDoc)?.role).toBe("editor");
    expect(items.owned.find((doc) => doc.id === filedDoc)).toMatchObject({ role: "owner", folderId: folder });
    expect(items.shared).toEqual([]);
    expect(idsOf(items.archived)).toEqual([binnedDoc]);
    expect(items.archived[0].updatedAt).toBeInstanceOf(Date);
    expect(idsOf(items.folders)).toEqual([folder, privateFolder].sort());
    expect(items.sharedFolders).toEqual([]);
    expect(items.services).toEqual([]);
  });

  it("gives a direct share only that document, and no folder", async () => {
    const items = await tree.loadWorkspaceTreeItems(docMember, everyId());
    expect(items.owned).toEqual([]);
    expect(items.shared.map((doc) => [doc.id, doc.role, doc.viaFolderName])).toEqual([[looseDoc, "viewer", null]]);
    expect(items.archived).toEqual([]);
    expect(items.folders).toEqual([]);
    expect(items.sharedFolders).toEqual([]);
  });

  it("gives a folder share the folder and what is filed in it, through the folder", async () => {
    const items = await tree.loadWorkspaceTreeItems(folderMember, everyId());
    expect(items.owned.map((doc) => [doc.id, doc.role])).toEqual([[foreignDoc, "owner"]]);
    expect(items.shared.map((doc) => [doc.id, doc.role, doc.viaFolderName])).toEqual([
      [filedDoc, "editor", "Tree shared"],
    ]);
    expect(items.sharedFolders.map((f) => [f.id, f.role, f.ownerId])).toEqual([[folder, "editor", owner]]);
    expect(items.folders).toEqual([]);
  });

  it("gives a stranger nothing", async () => {
    const items = await tree.loadWorkspaceTreeItems(stranger, everyId());
    expect(items).toEqual({ owned: [], shared: [], archived: [], folders: [], sharedFolders: [], services: [] });
  });

  it("returns exactly the whole tree's rows for the ids asked about", async () => {
    for (const userId of userIds) {
      const ids = everyId();
      const [whole, items] = await Promise.all([
        tree.loadWorkspaceTreeLists(userId),
        tree.loadWorkspaceTreeLists(userId, ids),
      ]);
      const wantedDocs = new Set(ids.documentIds);
      const wantedFolders = new Set(ids.folderIds);
      const byId = <T extends { id: string }>(rows: T[]) => [...rows].sort((a, b) => a.id.localeCompare(b.id));
      expect(byId(items.owned)).toEqual(byId(whole.owned.filter((doc) => wantedDocs.has(doc.id))));
      expect(byId(items.shared)).toEqual(byId(whole.shared.filter((doc) => wantedDocs.has(doc.id))));
      expect(byId(items.archived)).toEqual(byId(whole.archived.filter((doc) => wantedDocs.has(doc.id))));
      expect(byId(items.folders)).toEqual(byId(whole.folders.filter((f) => wantedFolders.has(f.id))));
      expect(byId(items.sharedFolders)).toEqual(
        byId(whole.sharedFolders.filter((f) => wantedFolders.has(f.id))),
      );
    }
  });

  it("gives folders a version that moves with the folder, and for a share with its role", async () => {
    const read = async (userId: string) => {
      const lists = await tree.loadWorkspaceTreeItems(userId, { documentIds: [], folderIds: [folder] });
      return [...lists.folders, ...lists.sharedFolders].find((item) => item.id === folder)!;
    };
    const set = (at: string) =>
      db.update(schema.folders).set({ updatedAt: new Date(at) }).where(orm.eq(schema.folders.id, folder));
    const setShare = (at: string) =>
      db
        .update(schema.folderPermissions)
        .set({ updatedAt: new Date(at) })
        .where(orm.eq(schema.folderPermissions.folderId, folder));

    await set("2026-01-01T00:00:00.000Z");
    await setShare("2026-01-01T00:00:00.000Z");
    expect((await read(owner)).version).toBe(Date.parse("2026-01-01T00:00:00.000Z"));
    expect((await read(folderMember)).version).toBe(Date.parse("2026-01-01T00:00:00.000Z"));

    await set("2026-02-01T00:00:00.123Z");
    expect((await read(owner)).version).toBe(Date.parse("2026-02-01T00:00:00.123Z"));
    expect((await read(folderMember)).version).toBe(Date.parse("2026-02-01T00:00:00.123Z"));

    // A role change touches only the share, and still moves what the member reads.
    await setShare("2026-03-01T00:00:00.000Z");
    expect((await read(owner)).version).toBe(Date.parse("2026-02-01T00:00:00.123Z"));
    expect((await read(folderMember)).version).toBe(Date.parse("2026-03-01T00:00:00.000Z"));
  });

  it("asks nothing of the database for empty id lists", async () => {
    const items = await tree.loadWorkspaceTreeItems(owner, { documentIds: [], folderIds: [] });
    expect(items).toEqual({ owned: [], shared: [], archived: [], folders: [], sharedFolders: [] });
  });

  it("parses item queries: comma lists, repeats, uuids only, at most 200", () => {
    const a = randomUUID();
    const b = randomUUID();
    expect(tree.parseWorkspaceTreeItemQuery(new URLSearchParams(`docs=${a},${b}&docs=${a}&folders=${b}`))).toEqual({
      documentIds: [a, b],
      folderIds: [b],
    });
    expect(tree.parseWorkspaceTreeItemQuery(new URLSearchParams("docs=nope"))).toBeNull();
    const tooMany = Array.from({ length: 201 }, () => randomUUID()).join(",");
    expect(tree.parseWorkspaceTreeItemQuery(new URLSearchParams(`folders=${tooMany}`))).toBeNull();
    expect(tree.parseWorkspaceTreeItemQuery(new URLSearchParams(""))).toEqual({ documentIds: [], folderIds: [] });
  });

  it("tells the folder member who loses a document moved out of the shared folder", async () => {
    const received: { topic: string; ids: string[] | null }[] = [];
    const off = events.subscribeToLiveEvents(folderMember, (notice) => received.push(notice));
    const offStranger = events.subscribeToLiveEvents(stranger, (notice) => received.push({ ...notice, topic: "stranger" }));
    await (globalThis as { __vaultLiveEvents?: { listening: Promise<unknown> } }).__vaultLiveEvents?.listening;

    try {
      expect(await foldersData.moveDocumentToFolderForUser(owner, filedDoc, null)).toBe(true);

      await expect
        .poll(() => received.some((notice) => notice.topic === "docs" && notice.ids?.includes(filedDoc)), {
          timeout: 5000,
        })
        .toBe(true);
      expect(received.some((notice) => notice.topic === "stranger")).toBe(false);

      // ...and its refetch now finds the document gone.
      const items = await tree.loadWorkspaceTreeItems(folderMember, { documentIds: [filedDoc], folderIds: [] });
      expect(items.shared).toEqual([]);
    } finally {
      off();
      offStranger();
    }
  });
});
