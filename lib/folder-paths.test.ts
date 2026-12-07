import { describe, expect, it } from "vitest";

import {
  buildDocumentFolderPaths,
  buildFolderPaths,
  collectFolderSubtreeIds,
  collectHiddenFolderIds,
  isHiddenDocumentTitle,
  isHiddenFolderName,
  resolveFolderAncestry,
  resolveFolderRef,
  withoutHiddenDocuments,
} from "@/lib/folder-paths";

describe("buildFolderPaths", () => {
  it("returns the bare name for a root folder", () => {
    const paths = buildFolderPaths([{ id: "a", name: "Work", parentId: null }]);

    expect(paths.get("a")).toBe("Work");
  });

  it("joins nested folders parent-first", () => {
    const paths = buildFolderPaths([
      { id: "a", name: "Work", parentId: null },
      { id: "b", name: "Specs", parentId: "a" },
      { id: "c", name: "2026", parentId: "b" },
    ]);

    expect(paths.get("c")).toBe("Work/Specs/2026");
  });

  it("stops at an ancestor the user cannot see", () => {
    // A shared folder whose parent was not shared: the walk yields the visible
    // suffix rather than inventing a path through a folder the user can't see.
    const paths = buildFolderPaths([
      { id: "child", name: "Handoff", parentId: "invisible-parent" },
    ]);

    expect(paths.get("child")).toBe("Handoff");
  });

  it("terminates on a parent cycle instead of looping", () => {
    const paths = buildFolderPaths([
      { id: "a", name: "A", parentId: "b" },
      { id: "b", name: "B", parentId: "a" },
    ]);

    expect(paths.get("a")).toBe("B/A");
    expect(paths.get("b")).toBe("A/B");
  });

  it("terminates on a self-referencing folder", () => {
    const paths = buildFolderPaths([{ id: "a", name: "Loop", parentId: "a" }]);

    expect(paths.get("a")).toBe("Loop");
  });

  it("returns an empty map for no folders", () => {
    expect(buildFolderPaths([]).size).toBe(0);
  });
});

describe("resolveFolderAncestry", () => {
  const tree = [
    { id: "a", name: "Work", parentId: null },
    { id: "b", name: "Specs", parentId: "a" },
    { id: "c", name: "2026", parentId: "b" },
  ];

  it("returns the chain root-first, ending at the folder itself", () => {
    expect(resolveFolderAncestry(tree, "c").map((folder) => folder.name)).toEqual(
      ["Work", "Specs", "2026"],
    );
  });

  it("returns nothing for a document at the vault root", () => {
    expect(resolveFolderAncestry(tree, null)).toEqual([]);
  });

  it("returns nothing for a folder the caller cannot see", () => {
    expect(resolveFolderAncestry(tree, "missing")).toEqual([]);
  });

  it("stops at an ancestor the caller cannot see", () => {
    expect(
      resolveFolderAncestry(
        [{ id: "child", name: "Handoff", parentId: "invisible" }],
        "child",
      ).map((folder) => folder.name),
    ).toEqual(["Handoff"]);
  });

  it("terminates on a parent cycle instead of looping", () => {
    expect(
      resolveFolderAncestry(
        [
          { id: "a", name: "A", parentId: "b" },
          { id: "b", name: "B", parentId: "a" },
        ],
        "a",
      ).map((folder) => folder.name),
    ).toEqual(["B", "A"]);
  });
});

describe("buildDocumentFolderPaths", () => {
  const folders = [
    { id: "a", name: "Work", parentId: null },
    { id: "b", name: "Specs", parentId: "a" },
  ];

  it("maps a document href to its folder path", () => {
    const paths = buildDocumentFolderPaths(folders, [
      { href: "/docs/1", folderId: "b" },
    ]);

    expect(paths.get("/docs/1")).toBe("Work/Specs");
  });

  it("keys by the query-free href so a share link still resolves", () => {
    const paths = buildDocumentFolderPaths(folders, [
      { href: "/docs/1?share=abc", folderId: "a" },
    ]);

    expect(paths.get("/docs/1")).toBe("Work");
  });

  it("omits root documents and documents in unseen folders", () => {
    const paths = buildDocumentFolderPaths(folders, [
      { href: "/docs/1", folderId: null },
      { href: "/docs/2", folderId: "invisible" },
    ]);

    expect(paths.size).toBe(0);
  });
});

describe("resolveFolderRef", () => {
  const folders = [
    { id: "courses", name: "Courses", parentId: null },
    { id: "cs101", name: "CS101", parentId: "courses" },
    { id: "ma201", name: "MA201", parentId: "courses" },
    { id: "work", name: "Work", parentId: null },
    { id: "work-twin", name: "Work", parentId: null },
  ];

  it("accepts an id or a case-insensitive path with stray slashes", () => {
    expect(resolveFolderRef(folders, "cs101")).toMatchObject({ ok: true, folder: { id: "cs101" } });
    expect(resolveFolderRef(folders, "/courses//CS101/")).toMatchObject({
      ok: true,
      folder: { id: "cs101" },
    });
  });

  it("refuses an ambiguous path instead of guessing", () => {
    const result = resolveFolderRef(folders, "Work");
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toMatch(/matches 2 folders/);
  });

  it("suggests close paths for an unknown one", () => {
    const result = resolveFolderRef(folders, "Classes/CS101");
    expect(!result.ok && result.error).toMatch(/Courses\/CS101/);
  });
});

describe("collectFolderSubtreeIds", () => {
  it("returns the folder and every descendant, root first", () => {
    expect(
      collectFolderSubtreeIds(
        [
          { id: "a", name: "A", parentId: null },
          { id: "b", name: "B", parentId: "a" },
          { id: "c", name: "C", parentId: "b" },
          { id: "d", name: "D", parentId: null },
        ],
        "a",
      ),
    ).toEqual(["a", "b", "c"]);
  });

  it("does not loop on a cycle", () => {
    expect(
      collectFolderSubtreeIds(
        [
          { id: "a", name: "A", parentId: "b" },
          { id: "b", name: "B", parentId: "a" },
        ],
        "a",
      ),
    ).toEqual(["a", "b"]);
  });
});

describe("hidden folders", () => {
  const folders = [
    { id: "kb", name: ".kb", parentId: null },
    { id: "projects", name: "projects", parentId: "kb" },
    { id: "deep", name: "deep", parentId: "projects" },
    { id: "notes", name: "Notes", parentId: null },
    { id: "dotted", name: "v1.2 notes", parentId: "notes" },
  ];

  it("treats a leading dot as hidden, not a dot elsewhere", () => {
    expect(isHiddenFolderName(".kb")).toBe(true);
    expect(isHiddenFolderName("  .kb")).toBe(true);
    expect(isHiddenFolderName("v1.2 notes")).toBe(false);
  });

  it("hides a dot folder and everything beneath it", () => {
    expect([...collectHiddenFolderIds(folders)].sort()).toEqual([
      "deep",
      "kb",
      "projects",
    ]);
  });

  it("does not loop on a cycle", () => {
    expect(
      collectHiddenFolderIds([
        { id: "a", name: "A", parentId: "b" },
        { id: "b", name: "B", parentId: "a" },
      ]).size,
    ).toBe(0);
  });

  it("drops only the documents filed in hidden folders", () => {
    expect(
      withoutHiddenDocuments(folders, [
        { id: "1", title: "A", folderId: null },
        { id: "2", title: "B", folderId: "deep" },
        { id: "3", title: "C", folderId: "dotted" },
        { id: "4", title: "D", folderId: "gone" },
        { id: "5", title: "E" },
      ]).map((document) => document.id),
    ).toEqual(["1", "3", "4", "5"]);
  });

  it("treats a title with a leading dot as hidden, not a dot elsewhere", () => {
    expect(isHiddenDocumentTitle(".template")).toBe(true);
    expect(isHiddenDocumentTitle("  .Template")).toBe(true);
    expect(isHiddenDocumentTitle(".")).toBe(true);
    expect(isHiddenDocumentTitle("v1.2 notes")).toBe(false);
    expect(isHiddenDocumentTitle("Notes.")).toBe(false);
    expect(isHiddenDocumentTitle("")).toBe(false);
  });

  it("drops dot documents wherever they are filed", () => {
    expect(
      withoutHiddenDocuments(folders, [
        { id: "1", title: ".template", folderId: "notes" },
        { id: "2", title: ".draft", folderId: null },
        { id: "3", title: "Recipes", folderId: "notes" },
        { id: "4", title: "v1.2", folderId: null },
      ]).map((document) => document.id),
    ).toEqual(["3", "4"]);
    expect(
      withoutHiddenDocuments([], [{ id: "1", title: ".template" }]),
    ).toEqual([]);
  });
});
