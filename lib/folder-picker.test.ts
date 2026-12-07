import { describe, expect, it } from "vitest";

import {
  FOLDER_SEARCH_LIMIT,
  folderAncestorIds,
  folderTreeRows,
  searchFolders,
  type FolderPickerNode,
} from "./folder-picker";

const folders: FolderPickerNode[] = [
  { id: "food", name: "Food", parentId: null },
  { id: "marinades", name: "Marinades", parentId: "food" },
  { id: "sauces", name: "Sauces", parentId: "food" },
  { id: "bbq", name: "BBQ", parentId: "marinades" },
  { id: "work", name: "Work", parentId: null },
  { id: "archive", name: "archive", parentId: null },
];

function names(rows: { folder: FolderPickerNode }[]): string[] {
  return rows.map((row) => row.folder.name);
}

describe("folderTreeRows", () => {
  it("shows only top-level folders when nothing is expanded, sorted by name", () => {
    const rows = folderTreeRows(folders, new Set());
    expect(names(rows)).toEqual(["archive", "Food", "Work"]);
    expect(rows.map((row) => [row.depth, row.hasChildren, row.expanded])).toEqual([
      [0, false, false],
      [0, true, false],
      [0, false, false],
    ]);
  });

  it("shows the children of expanded folders, depth first", () => {
    const rows = folderTreeRows(folders, new Set(["food", "marinades"]));
    expect(names(rows)).toEqual(["archive", "Food", "Marinades", "BBQ", "Sauces", "Work"]);
    expect(rows.map((row) => row.depth)).toEqual([0, 0, 1, 2, 1, 0]);
    expect(rows.find((row) => row.folder.id === "bbq")?.parentId).toBe("marinades");
  });

  it("does not show children of a collapsed folder under an expanded id", () => {
    // "marinades" is expanded, but its parent is not: BBQ stays hidden.
    expect(names(folderTreeRows(folders, new Set(["marinades"])))).toEqual(["archive", "Food", "Work"]);
  });

  it("sorts siblings by sortOrder first, then by name", () => {
    const ordered: FolderPickerNode[] = [
      { id: "a", name: "Alpha", parentId: null, sortOrder: 2 },
      { id: "b", name: "Beta", parentId: null, sortOrder: 1 },
      { id: "c", name: "Gamma", parentId: null, sortOrder: 1 },
      { id: "d", name: "Delta", parentId: null },
    ];
    expect(names(folderTreeRows(ordered, new Set()))).toEqual(["Beta", "Gamma", "Alpha", "Delta"]);
  });

  it("sorts names numerically", () => {
    const numbered = ["Week 10", "Week 2", "Week 1"].map((name) => ({ id: name, name, parentId: null }));
    expect(names(folderTreeRows(numbered, new Set()))).toEqual(["Week 1", "Week 2", "Week 10"]);
  });

  it("puts a folder whose parent is not in the list at the top level", () => {
    const shared: FolderPickerNode[] = [
      { id: "child", name: "Recipes", parentId: "someone-elses-folder" },
      { id: "grandchild", name: "Soups", parentId: "child" },
    ];
    const rows = folderTreeRows(shared, new Set(["child"]));
    expect(names(rows)).toEqual(["Recipes", "Soups"]);
    expect(rows[0]).toMatchObject({ depth: 0, parentId: null, hasChildren: true, expanded: true });
  });

  it("breaks a parentId cycle instead of looping or hiding its folders", () => {
    const looped: FolderPickerNode[] = [
      { id: "x", name: "X", parentId: "y" },
      { id: "y", name: "Y", parentId: "x" },
      { id: "z", name: "Z", parentId: "y" },
      { id: "self", name: "Self", parentId: "self" },
    ];
    const rows = folderTreeRows(looped, new Set(["x", "y", "z", "self"]));
    expect(names(rows)).toEqual(["Self", "X", "Y", "Z"]);
    expect(rows.map((row) => row.depth)).toEqual([0, 0, 1, 2]);
  });
});

describe("folderAncestorIds", () => {
  it("lists the ancestors top first, without the folder itself", () => {
    expect(folderAncestorIds(folders, "bbq")).toEqual(["food", "marinades"]);
    expect(folderAncestorIds(folders, "food")).toEqual([]);
    expect(folderAncestorIds(folders, null)).toEqual([]);
    expect(folderAncestorIds(folders, "missing")).toEqual([]);
  });

  it("stops at a missing parent or a cycle", () => {
    expect(folderAncestorIds([{ id: "a", name: "A", parentId: "gone" }], "a")).toEqual([]);
    const looped = [
      { id: "x", name: "X", parentId: "y" },
      { id: "y", name: "Y", parentId: "x" },
    ];
    expect(folderAncestorIds(looped, "x")).toEqual(["y"]);
  });
});

describe("searchFolders", () => {
  const groups = [{ id: "own", folders }];

  it("returns nothing for an empty query", () => {
    expect(searchFolders(groups, "  ")).toEqual([]);
  });

  it("finds a folder by its full path", () => {
    const [first] = searchFolders(groups, "food/mar");
    expect(first).toMatchObject({
      folder: { id: "marinades" },
      path: "Food/Marinades",
      parentPath: "Food",
      nameMatched: false,
      parentPathIndices: [0, 1, 2, 3],
      nameIndices: [0, 1, 2],
    });
  });

  it("ranks a name match above a path-only match", () => {
    // "BBQ" matches "mar" only through its path, Food/Marinades/BBQ.
    const rows = searchFolders(groups, "mar");
    expect(rows.map((row) => row.folder.id)).toEqual(["marinades", "bbq"]);
    expect(rows[0]).toMatchObject({ nameMatched: true, nameIndices: [0, 1, 2], parentPathIndices: [] });
    expect(rows[1]).toMatchObject({ nameMatched: false, parentPath: "Food/Marinades", parentPathIndices: [5, 6, 7] });
  });

  it("ranks better matches first and breaks ties by shorter path", () => {
    const rows = searchFolders(
      [
        {
          id: "own",
          folders: [
            { id: "1", name: "Old notes", parentId: null },
            { id: "2", name: "Notes", parentId: "3" },
            { id: "3", name: "Projects", parentId: null },
            { id: "4", name: "Notes", parentId: null },
            { id: "5", name: "Keynotes", parentId: null },
          ],
        },
      ],
      "notes",
    );
    expect(rows.map((row) => row.path)).toEqual(["Notes", "Projects/Notes", "Old notes", "Keynotes"]);
  });

  it("ranks across groups and tags each row with its group", () => {
    const rows = searchFolders(
      [
        { id: "own", folders: [{ id: "a", name: "Recipe drafts", parentId: null }] },
        { id: "shared", folders: [{ id: "b", name: "Recipes", parentId: "invisible" }] },
      ],
      "recipes",
    );
    expect(rows.map((row) => [row.groupId, row.folder.id])).toEqual([
      ["shared", "b"],
      ["own", "a"],
    ]);
    expect(rows[0]?.parentPath).toBe("");
  });

  it("caps the number of rows", () => {
    const many = Array.from({ length: 80 }, (_, index) => ({ id: `f${index}`, name: `Folder ${index}`, parentId: null }));
    expect(searchFolders([{ id: "own", folders: many }], "folder")).toHaveLength(FOLDER_SEARCH_LIMIT);
    expect(searchFolders([{ id: "own", folders: many }], "folder", 5)).toHaveLength(5);
  });
});
