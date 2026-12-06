import { describe, expect, it } from "vitest";

import {
  deriveDocumentFolderPaths,
  deriveDocumentIcons,
  deriveWorkspaceTreeLists,
  emptyWorkspaceTree,
  mergeWorkspaceTreeItems,
  normalizeWorkspaceTree,
  patchWorkspaceTreeDocument,
  removeWorkspaceTreeDocument,
  removeWorkspaceTreeDocumentLocally,
  replaceWorkspaceTree,
  upsertWorkspaceTreeDocument,
  type WorkspaceTreeDocumentInput,
  type WorkspaceTreeListsInput,
  type WorkspaceTreeSnapshotInput,
} from "@/lib/live/workspace-tree";

const t1 = "2026-12-01T10:00:00.000Z";
const t2 = "2026-12-02T10:00:00.000Z";
const t3 = "2026-12-03T10:00:00.000Z";

function doc(
  id: string,
  overrides: Partial<WorkspaceTreeDocumentInput> = {},
): WorkspaceTreeDocumentInput {
  return {
    id,
    title: `Doc ${id}`,
    href: `/docs/${id}`,
    updatedAt: t1,
    visibility: "private",
    role: "owner",
    folderId: null,
    icon: null,
    ...overrides,
  };
}

function lists(overrides: Partial<WorkspaceTreeListsInput> = {}): WorkspaceTreeListsInput {
  return { owned: [], shared: [], archived: [], folders: [], sharedFolders: [], ...overrides };
}

function snapshot(overrides: Partial<WorkspaceTreeSnapshotInput> = {}): WorkspaceTreeSnapshotInput {
  return { ...lists(), services: [], pinnedDocumentIds: [], ...overrides };
}

const base = () =>
  normalizeWorkspaceTree(
    snapshot({
      owned: [
        doc("a", { updatedAt: t1 }),
        doc("b", { updatedAt: t2, visibility: "public", folderId: "f1", icon: "📘" }),
        doc("foreign", { role: "editor", folderId: "f1" }),
      ],
      shared: [
        doc("s", { role: "viewer", ownerId: "u2", ownerName: "Ada", viaFolderName: "Shared" }),
      ],
      archived: [{ id: "x", title: "Binned", deletedAt: t2, updatedAt: t2 }],
      folders: [
        { id: "f2", name: "Zeta", parentId: null, sortOrder: 0 },
        { id: "f1", name: "Alpha", parentId: null, sortOrder: 0 },
      ],
      sharedFolders: [
        {
          id: "sf",
          name: "Shared",
          parentId: null,
          ownerId: "u2",
          ownerName: "Ada",
          ownerUsername: "ada",
          role: "viewer",
        },
      ],
      pinnedDocumentIds: ["b"],
    }),
  );

describe("normalizeWorkspaceTree", () => {
  it("keeps one record per document, with the relationship as its section", () => {
    const tree = base();
    expect(Object.fromEntries(Object.values(tree.docs).map((d) => [d.id, d.section]))).toEqual({
      a: "owned",
      b: "owned",
      foreign: "foreign",
      s: "shared",
      x: "archived",
    });
    expect(tree.docs.b.version).toBe(Date.parse(t2));
    expect(tree.docs.x.deletedAt).toBe(Date.parse(t2));
  });

  it("files a document reachable two ways under its strongest relationship", () => {
    const tree = normalizeWorkspaceTree(
      snapshot({
        owned: [doc("d", { role: "editor" })],
        shared: [doc("d", { role: "viewer", ownerId: "u2" })],
      }),
    );
    expect(Object.keys(tree.docs)).toEqual(["d"]);
    expect(tree.docs.d.section).toBe("foreign");
  });

  it("accepts Date and ISO dates alike", () => {
    const fromDate = normalizeWorkspaceTree(snapshot({ owned: [doc("a", { updatedAt: new Date(t2) })] }));
    const fromString = normalizeWorkspaceTree(snapshot({ owned: [doc("a", { updatedAt: t2 })] }));
    expect(fromDate.docs.a).toEqual(fromString.docs.a);
  });
});

describe("deriveWorkspaceTreeLists", () => {
  it("derives the panel lists, newest first, and the owner's published documents", () => {
    const derived = deriveWorkspaceTreeLists(base());
    expect(derived.owned.map((d) => d.id)).toEqual(["b", "a", "foreign"]);
    expect(derived.owned[0]).toMatchObject({ id: "b", href: "/docs/b", role: "owner", icon: "📘" });
    expect(derived.owned[0].updatedAt).toEqual(new Date(t2));
    expect(derived.published.map((d) => d.id)).toEqual(["b"]);
    expect(derived.shared[0]).toMatchObject({ id: "s", ownerName: "Ada", viaFolderName: "Shared" });
    expect(derived.archived).toEqual([
      { id: "x", title: "Binned", deletedAt: new Date(t2), updatedAt: new Date(t2) },
    ]);
    expect(derived.folders.map((f) => f.name)).toEqual(["Alpha", "Zeta"]);
    expect(derived.pinnedDocumentIds).toEqual(["b"]);
  });

  it("keeps unchanged lists and items by reference", () => {
    const tree = base();
    const before = deriveWorkspaceTreeLists(tree);
    const renamed = patchWorkspaceTreeDocument(tree, { id: "a", title: "Renamed" });
    const after = deriveWorkspaceTreeLists(renamed);
    expect(after.folders).toBe(before.folders);
    expect(after.sharedFolders).toBe(before.sharedFolders);
    expect(after.pinnedDocumentIds).toBe(before.pinnedDocumentIds);
    expect(after.owned).not.toBe(before.owned);
    expect(after.owned.find((d) => d.id === "b")).toBe(before.owned.find((d) => d.id === "b"));
    expect(deriveWorkspaceTreeLists(renamed).owned).toBe(after.owned);
  });

  it("derives folder paths and icons by href", () => {
    const derived = deriveWorkspaceTreeLists(base());
    expect(deriveDocumentFolderPaths(derived).get("/docs/b")).toBe("Alpha");
    expect(deriveDocumentIcons(derived).get("/docs/b")).toBe("📘");
  });
});

describe("upsert and remove", () => {
  it("never lets an older server read overwrite a newer record", () => {
    const tree = base();
    const older = normalizeWorkspaceTree(
      snapshot({ owned: [doc("b", { title: "Old", updatedAt: t1 })] }),
    ).docs.b;
    expect(upsertWorkspaceTreeDocument(tree, older)).toBe(tree);
  });

  it("applies a read at the same version (a share role changed, updatedAt did not)", () => {
    const tree = base();
    const promoted = normalizeWorkspaceTree(
      snapshot({
        shared: [doc("s", { role: "editor", ownerId: "u2", ownerName: "Ada", viaFolderName: "Shared" })],
      }),
    ).docs.s;
    expect(upsertWorkspaceTreeDocument(tree, promoted).docs.s.role).toBe("editor");
  });

  it("returns the same tree for an identical record and for removing an unknown id", () => {
    const tree = base();
    expect(upsertWorkspaceTreeDocument(tree, { ...tree.docs.a })).toBe(tree);
    expect(removeWorkspaceTreeDocument(tree, "nope")).toBe(tree);
    expect(removeWorkspaceTreeDocument(tree, "a").docs.a).toBeUndefined();
  });
});

describe("mergeWorkspaceTreeItems", () => {
  it("upserts what came back and removes what was asked for but did not", () => {
    const tree = base();
    const next = mergeWorkspaceTreeItems(
      tree,
      { documentIds: ["a", "s", "new"], folderIds: ["f1", "sf"] },
      lists({
        owned: [doc("a", { title: "A2", updatedAt: t3 }), doc("new", { updatedAt: t3 })],
        folders: [{ id: "f1", name: "Alpha 2", parentId: null, sortOrder: 0 }],
      }),
    );
    expect(next.docs.a.title).toBe("A2");
    expect(next.docs.new.section).toBe("owned");
    expect(next.docs.s).toBeUndefined(); // unshared
    expect(next.docs.b).toBe(tree.docs.b); // not asked about
    expect(next.folders.f1.name).toBe("Alpha 2");
    expect(next.folders.f2).toBe(tree.folders.f2);
    expect(next.sharedFolders.sf).toBeUndefined();
  });

  it("moves a document between sections in one write", () => {
    const tree = base();
    const binned = mergeWorkspaceTreeItems(
      tree,
      { documentIds: ["a"], folderIds: [] },
      lists({ archived: [{ id: "a", title: "Doc a", deletedAt: t3, updatedAt: t3 }] }),
    );
    expect(binned.docs.a.section).toBe("archived");
    expect(deriveWorkspaceTreeLists(binned).archived.map((d) => d.id)).toEqual(["a", "x"]);
  });

  it("replaces services when the response carries them, and is a no-op otherwise", () => {
    const tree = base();
    expect(mergeWorkspaceTreeItems(tree, { documentIds: [], folderIds: [] }, lists())).toBe(tree);
    const services = [
      {
        id: "svc",
        slug: "den",
        displayName: "Den",
        icon: null,
        groups: [{ id: "g", name: "G", documents: [{ id: "gd", title: "Group doc", href: "/docs/gd", updatedAt: t2 }] }],
      },
    ];
    const next = mergeWorkspaceTreeItems(tree, { documentIds: ["gd"], folderIds: [] }, lists({ services }));
    expect(next.services[0].groups[0].documents[0].updatedAt).toEqual(new Date(t2));
  });
});

describe("replaceWorkspaceTree", () => {
  it("takes the fresh tree but keeps records the cache holds at a newer version", () => {
    const current = mergeWorkspaceTreeItems(
      base(),
      { documentIds: ["a"], folderIds: [] },
      lists({ owned: [doc("a", { title: "Newest", updatedAt: t3 })] }),
    );
    const fresh = normalizeWorkspaceTree(snapshot({ owned: [doc("a", { title: "Older", updatedAt: t1 })] }));
    const next = replaceWorkspaceTree(current, fresh);
    expect(next.docs.a.title).toBe("Newest");
    expect(Object.keys(next.docs)).toEqual(["a"]);
    expect(next.folders).toEqual({});
  });

  it("keeps the current parts by reference when nothing changed", () => {
    const current = base();
    const next = replaceWorkspaceTree(current, base());
    expect(next.docs).toBe(current.docs);
    expect(next.folders).toBe(current.folders);
    expect(next.sharedFolders).toBe(current.sharedFolders);
    expect(next.pinnedDocumentIds).toBe(current.pinnedDocumentIds);
    expect(replaceWorkspaceTree(undefined, current)).toBe(current);
  });
});

describe("folder version guard", () => {
  const folder = (name: string, version: number) => ({ id: "f9", name, parentId: null, sortOrder: 0, version });
  const shared = (role: "editor" | "viewer", version: number) => ({
    id: "sf9",
    name: "Theirs",
    parentId: null,
    ownerId: "u2",
    ownerName: "Ada",
    ownerUsername: "ada",
    role,
    version,
  });

  it("an items response never undoes a newer folder read", () => {
    const tree = normalizeWorkspaceTree(snapshot({ folders: [folder("Renamed", 2000)] }));
    const merged = mergeWorkspaceTreeItems(
      tree,
      { documentIds: [], folderIds: ["f9"] },
      lists({ folders: [folder("Old name", 1000)] }),
    );
    expect(merged).toBe(tree);
    expect(merged.folders.f9.name).toBe("Renamed");
  });

  it("a whole snapshot rendered before a rename keeps the renamed folder", () => {
    const current = normalizeWorkspaceTree(
      snapshot({ folders: [folder("Renamed", 2000)], sharedFolders: [shared("editor", 2000)] }),
    );
    const stale = normalizeWorkspaceTree(
      snapshot({ folders: [folder("Old name", 1000)], sharedFolders: [shared("viewer", 1000)] }),
    );
    const replaced = replaceWorkspaceTree(current, stale);
    expect(replaced.folders).toBe(current.folders);
    expect(replaced.sharedFolders).toBe(current.sharedFolders);
  });

  it("takes newer and same-version reads, and drops folders a snapshot no longer has", () => {
    const current = normalizeWorkspaceTree(snapshot({ folders: [folder("Old name", 1000)] }));
    expect(replaceWorkspaceTree(current, normalizeWorkspaceTree(snapshot({ folders: [folder("New", 2000)] }))).folders.f9.name).toBe("New");
    expect(
      mergeWorkspaceTreeItems(current, { documentIds: [], folderIds: ["f9"] }, lists({ folders: [folder("Same time", 1000)] }))
        .folders.f9.name,
    ).toBe("Same time");
    expect(replaceWorkspaceTree(current, normalizeWorkspaceTree(snapshot())).folders).toEqual({});
  });

  it("treats a folder without a version (a local record) as older than any read", () => {
    const local = normalizeWorkspaceTree(snapshot({ folders: [{ id: "f9", name: "Local", parentId: null, sortOrder: 0 }] }));
    expect(
      mergeWorkspaceTreeItems(local, { documentIds: [], folderIds: ["f9"] }, lists({ folders: [folder("Server", 1)] }))
        .folders.f9.name,
    ).toBe("Server");
  });
});

describe("local patches", () => {
  it("retitles without touching the server version", () => {
    const tree = base();
    const next = patchWorkspaceTreeDocument(tree, { id: "a", title: "Typed" });
    expect(next.docs.a.title).toBe("Typed");
    expect(next.docs.a.version).toBe(tree.docs.a.version);
    // ...so the server read of the save still lands.
    const saved = mergeWorkspaceTreeItems(
      next,
      { documentIds: ["a"], folderIds: [] },
      lists({ owned: [doc("a", { title: "Typed", updatedAt: t1 })] }),
    );
    expect(saved.docs.a.title).toBe("Typed");
  });

  it("ignores a patch older than the server version (a cached page re-announcing)", () => {
    const tree = base();
    expect(patchWorkspaceTreeDocument(tree, { id: "b", title: "Stale", updatedAt: t1 })).toBe(tree);
    expect(patchWorkspaceTreeDocument(tree, { id: "b", title: "Same" })).not.toBe(tree);
  });

  it("adds an unknown document as the viewer's own unless the patch says shared", () => {
    const tree = emptyWorkspaceTree();
    const own = patchWorkspaceTreeDocument(tree, { id: "n", title: " ", folderId: "f1" });
    expect(own.docs.n).toMatchObject({ section: "owned", title: "Untitled document", folderId: "f1", version: 0 });
    const theirs = patchWorkspaceTreeDocument(tree, { id: "n", title: "T", role: "viewer" });
    expect(theirs.docs.n.section).toBe("shared");
  });

  it("returns the same tree when a patch changes nothing", () => {
    const tree = base();
    expect(patchWorkspaceTreeDocument(tree, { id: "a", title: tree.docs.a.title })).toBe(tree);
  });

  it("moves the viewer's own document to the Bin, and drops anyone else's", () => {
    const tree = base();
    const binned = removeWorkspaceTreeDocumentLocally(tree, "a", Date.parse(t3));
    expect(binned.docs.a).toMatchObject({ section: "archived", deletedAt: Date.parse(t3) });
    expect(removeWorkspaceTreeDocumentLocally(tree, "s").docs.s).toBeUndefined();
    expect(removeWorkspaceTreeDocumentLocally(tree, "foreign").docs.foreign).toBeUndefined();

    // A failed archive refetches the document, which lands back in place.
    const undone = mergeWorkspaceTreeItems(
      binned,
      { documentIds: ["a"], folderIds: [] },
      lists({ owned: [doc("a", { updatedAt: t1 })] }),
    );
    expect(undone.docs.a.section).toBe("owned");
  });
});
