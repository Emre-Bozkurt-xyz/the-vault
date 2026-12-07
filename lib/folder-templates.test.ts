import { describe, expect, it } from "vitest";

import {
  findFolderTemplate,
  folderTemplateCandidates,
  isFolderTemplateDocument,
  isFolderTemplateTitle,
} from "@/lib/folder-templates";

const folders = [
  { id: "food", name: "Food", parentId: null },
  { id: "recipes", name: "Recipes", parentId: "food" },
  { id: "soups", name: "Soups", parentId: "recipes" },
  { id: "work", name: "Work", parentId: null },
];

describe("isFolderTemplateTitle", () => {
  it("matches .template trimmed, in any case", () => {
    expect(isFolderTemplateTitle(".template")).toBe(true);
    expect(isFolderTemplateTitle("  .Template ")).toBe(true);
    expect(isFolderTemplateTitle(".TEMPLATE")).toBe(true);
  });

  it("does not match near misses", () => {
    expect(isFolderTemplateTitle("template")).toBe(false);
    expect(isFolderTemplateTitle(".templates")).toBe(false);
    expect(isFolderTemplateTitle(".template copy")).toBe(false);
    expect(isFolderTemplateTitle("Recipe .template")).toBe(false);
  });

  it("needs a folder to be a folder template", () => {
    expect(isFolderTemplateDocument({ id: "1", title: ".template", folderId: "food" })).toBe(true);
    expect(isFolderTemplateDocument({ id: "1", title: ".template", folderId: null })).toBe(false);
    expect(isFolderTemplateDocument({ id: "1", title: ".template" })).toBe(false);
  });
});

describe("findFolderTemplate", () => {
  it("uses the folder's own template first", () => {
    const documents = [
      { id: "t-food", title: ".template", folderId: "food" },
      { id: "t-recipes", title: ".template", folderId: "recipes" },
    ];
    const match = findFolderTemplate(folders, documents, "recipes");
    expect(match?.document.id).toBe("t-recipes");
    expect(match?.folder.name).toBe("Recipes");
  });

  it("inherits the nearest ancestor's template", () => {
    const documents = [
      { id: "t-food", title: ".template", folderId: "food" },
      { id: "soup", title: "Tomato soup", folderId: "soups" },
    ];
    const match = findFolderTemplate(folders, documents, "soups");
    expect(match?.document.id).toBe("t-food");
    expect(match?.folder.id).toBe("food");
  });

  it("returns null for the root, an unknown folder, or a folder without one", () => {
    const documents = [
      { id: "root", title: ".template", folderId: null },
      { id: "t-food", title: ".template", folderId: "food" },
    ];
    expect(findFolderTemplate(folders, documents, null)).toBeNull();
    expect(findFolderTemplate(folders, documents, undefined)).toBeNull();
    expect(findFolderTemplate(folders, documents, "gone")).toBeNull();
    expect(findFolderTemplate(folders, documents, "work")).toBeNull();
  });

  it("ignores a root .template", () => {
    expect(
      findFolderTemplate(folders, [{ id: "root", title: ".template", folderId: null }], "food"),
    ).toBeNull();
  });

  it("takes the lowest id when a folder holds two", () => {
    const documents = [
      { id: "b", title: ".template", folderId: "food" },
      { id: "a", title: ".Template", folderId: "food" },
    ];
    expect(findFolderTemplate(folders, documents, "food")?.document.id).toBe("a");
  });

  it("stops at an ancestor it cannot see, and does not loop on a cycle", () => {
    const shared = [{ id: "recipes", name: "Recipes", parentId: "food" }];
    expect(
      findFolderTemplate(shared, [{ id: "t-food", title: ".template", folderId: "food" }], "recipes"),
    ).toBeNull();

    const cycle = [
      { id: "a", name: "A", parentId: "b" },
      { id: "b", name: "B", parentId: "a" },
    ];
    expect(findFolderTemplate(cycle, [{ id: "t", title: ".template", folderId: "b" }], "a")?.document.id).toBe("t");
    expect(findFolderTemplate(cycle, [], "a")).toBeNull();
  });
});

describe("folderTemplateCandidates", () => {
  it("lists nearest first, lowest id first within a folder", () => {
    const documents = [
      { id: "f2", title: ".template", folderId: "food" },
      { id: "s1", title: ".template", folderId: "soups" },
      { id: "f1", title: ".template", folderId: "food" },
      { id: "other", title: "Notes", folderId: "recipes" },
      { id: "w", title: ".template", folderId: "work" },
    ];
    expect(
      folderTemplateCandidates(folders, documents, "soups").map((match) => [
        match.document.id,
        match.folder.id,
      ]),
    ).toEqual([
      ["s1", "soups"],
      ["f1", "food"],
      ["f2", "food"],
    ]);
  });
});
