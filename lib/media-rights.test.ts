import { describe, expect, it } from "vitest";

import {
  assetRights,
  canAddTo,
  describeSharing,
  folderRights,
  isSharedRoot,
  moveDestinations,
  type LibraryFolderNode,
} from "@/lib/media-rights";

//   mine                      (own)
//   └── mine-sub              (own)
//   trip                      (viewer)
//   └── day                   (editor, shared again on its own)
//       └── beach             (editor)
//   party                     (editor)
const folders: LibraryFolderNode[] = [
  { id: "mine", parentId: null, name: "Mine" },
  { id: "mine-sub", parentId: "mine", name: "Sub" },
  { id: "trip", parentId: null, name: "Trip", role: "viewer", ownerName: "Robin" },
  { id: "day", parentId: "trip", name: "Day", role: "editor", ownerName: "Robin" },
  { id: "beach", parentId: "day", name: "Beach", role: "editor", ownerName: "Robin" },
  { id: "party", parentId: null, name: "Party", role: "editor", ownerName: "Sam" },
];
const byId = new Map(folders.map((folder) => [folder.id, folder]));
const ids = (list: LibraryFolderNode[]) => list.map((folder) => folder.id);

describe("media rights", () => {
  it("gives the viewer everything on their own items", () => {
    expect(assetRights({ folderId: null }, byId)).toEqual({ edit: true, own: true });
    expect(assetRights({ folderId: "mine-sub" }, byId)).toEqual({ edit: true, own: true });
    expect(folderRights(byId.get("mine")!, byId)).toEqual({ edit: true, own: true });
    expect(canAddTo(null)).toBe(true);
  });

  it("follows the role of the folder a shared file is in", () => {
    expect(assetRights({ folderId: "trip" }, byId)).toEqual({ edit: false, own: false });
    expect(assetRights({ folderId: "day" }, byId)).toEqual({ edit: true, own: false });
    expect(canAddTo(byId.get("trip")!)).toBe(false);
    expect(canAddTo(byId.get("day")!)).toBe(true);
  });

  it("leaves a shared folder itself to its owner", () => {
    expect(folderRights(byId.get("party")!, byId).edit).toBe(false);
    // Its parent is view-only, so its own editor role doesn't cover renaming it.
    expect(folderRights(byId.get("day")!, byId).edit).toBe(false);
    expect(folderRights(byId.get("beach")!, byId).edit).toBe(true);
    expect(folders.filter(isSharedRoot).map((folder) => folder.id)).toEqual(["trip", "party"]);
  });

  it("offers destinations in the same library only", () => {
    const own = moveDestinations(folders, null);
    expect(ids(own.folders)).toEqual(["mine", "mine-sub"]);
    expect(own.includesRoot).toBe(true);
    const shared = moveDestinations(folders, "beach");
    expect(ids(shared.folders)).toEqual(["trip", "day", "beach"]);
    expect(shared.includesRoot).toBe(false);
  });
});

describe("describeSharing", () => {
  it("names every way an item can be seen, or says it is private", () => {
    expect(describeSharing({})).toBe("Private");
    expect(describeSharing({ people: true, link: true })).toBe("People you chose · Anyone with the link");
    expect(describeSharing({ listed: true, through: "Trip" })).toBe("Public gallery · Through “Trip”");
  });
});
