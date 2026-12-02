import { describe, expect, it } from "vitest";

import { STORED_ASSET_STATUSES } from "@/lib/asset-lifecycle";
import {
  RESTORABLE_ASSET_STATUSES,
  checkReplacementFile,
  formatLabel,
  diffMissingAssets,
  isRestorableKey,
  matchRestoreFiles,
  missingListText,
  normalizeRestoreName,
  renditionResetAfterRestore,
  restoredTypeMatches,
  stripDuplicateSuffix,
  userAssetPrefix,
  type MissingAsset,
} from "@/lib/asset-restore";

const USER = "11111111-1111-4111-8111-111111111111";
const prefix = userAssetPrefix(USER);

function row(id: string, status: string, key = `${prefix}${id}.png`) {
  return { id, status, storageKey: key };
}

let counter = 0;
function asset(overrides: Partial<MissingAsset> = {}): MissingAsset {
  counter += 1;
  return {
    id: `asset-${counter}`,
    displayName: "image.png",
    originalFilename: "image.png",
    sizeBytes: 1000,
    kind: "image",
    mimeType: "image/png",
    folderId: null,
    folderPath: null,
    status: "ready",
    createdAt: "2026-11-01T00:00:00.000Z",
    ...overrides,
  };
}

const file = (name: string, size: number) => ({ name, size });

describe("restorable statuses", () => {
  it("are exactly the statuses whose bytes are stored", () => {
    expect([...RESTORABLE_ASSET_STATUSES].sort()).toEqual([...STORED_ASSET_STATUSES].sort());
  });
});

describe("diffMissingAssets", () => {
  it("returns stored-status assets whose key is not in the listing", () => {
    const rows = [row("a", "ready"), row("b", "ready"), row("c", "trashed"), row("d", "trashed")];
    const present = new Set([`${prefix}a.png`, `${prefix}c.png`]);
    const { missing, outsidePrefix } = diffMissingAssets(rows, present, prefix);
    expect(missing.map((entry) => entry.id)).toEqual(["b", "d"]);
    expect(outsidePrefix).toEqual([]);
  });

  it("ignores pending, failed and deleted rows", () => {
    const rows = [row("p", "pending"), row("f", "failed"), row("x", "deleted")];
    expect(diffMissingAssets(rows, new Set(), prefix).missing).toEqual([]);
  });

  it("never offers keys outside the owner's prefix", () => {
    const other = "users/22222222-2222-4222-8222-222222222222/assets/z.png";
    const rows = [row("z", "ready", other), row("r", "ready", `users/${USER}/renditions/r/v2/thumb.webp`)];
    const { missing, outsidePrefix } = diffMissingAssets(rows, new Set(), prefix);
    expect(missing).toEqual([]);
    expect(outsidePrefix.map((entry) => entry.id)).toEqual(["z", "r"]);
  });

  it("handles empty inputs", () => {
    expect(diffMissingAssets([], new Set(), prefix)).toEqual({ missing: [], outsidePrefix: [] });
    expect(diffMissingAssets([row("a", "ready")], new Set(), prefix).missing).toHaveLength(1);
  });
});

describe("isRestorableKey", () => {
  it("accepts only direct children of the prefix", () => {
    expect(isRestorableKey(`${prefix}abc.jpg`, prefix)).toBe(true);
    expect(isRestorableKey(`${prefix}nested/abc.jpg`, prefix)).toBe(false);
    expect(isRestorableKey(`${prefix}..`, prefix)).toBe(false);
    expect(isRestorableKey(prefix, prefix)).toBe(false);
    expect(isRestorableKey(`${prefix}a.jpg`, prefix.slice(0, -1))).toBe(false);
  });
});

describe("stripDuplicateSuffix", () => {
  it("removes a browser's (N) before the extension", () => {
    expect(stripDuplicateSuffix("image (1).png")).toBe("image.png");
    expect(stripDuplicateSuffix("report(2).pdf")).toBe("report.pdf");
    expect(stripDuplicateSuffix("clip (12).tar.gz")).toBe("clip.tar.gz");
    expect(stripDuplicateSuffix("notes (3)")).toBe("notes");
    expect(stripDuplicateSuffix("my photo (1).JPG")).toBe("my photo.JPG");
  });

  it("leaves other names alone", () => {
    expect(stripDuplicateSuffix("image.png")).toBeNull();
    expect(stripDuplicateSuffix("(1).png")).toBeNull();
    expect(stripDuplicateSuffix("a (1) b.png")).toBeNull();
    expect(stripDuplicateSuffix("year (2025 trip).png")).toBeNull();
  });
});

describe("normalizeRestoreName", () => {
  it("trims, lowercases and NFC-normalizes", () => {
    expect(normalizeRestoreName("  Photo.JPG ")).toBe("photo.jpg");
    expect(normalizeRestoreName("Café.png")).toBe(normalizeRestoreName("Café.png"));
  });
});

describe("matchRestoreFiles", () => {
  it("matches on exact size plus name, ignoring case and spaces", () => {
    const a = asset({ displayName: "Beach.JPG", sizeBytes: 5000, mimeType: "image/jpeg" });
    const result = matchRestoreFiles([a], [file(" beach.jpg", 5000)]);
    expect(result.matched).toHaveLength(1);
    expect(result.matched[0].assets).toEqual([a]);
    expect(result.possible).toEqual([]);
    expect(result.unmatchedFiles).toEqual([]);
    expect(result.unmatchedAssets).toEqual([]);
  });

  it("also matches the original filename (a renamed asset)", () => {
    const a = asset({ displayName: "Cover photo.png", originalFilename: "IMG_0042.PNG", sizeBytes: 77 });
    expect(matchRestoreFiles([a], [file("img_0042.png", 77)]).matched[0].assets).toEqual([a]);
  });

  it("accepts a duplicate-download suffix only with the same size", () => {
    const a = asset({ displayName: "image.png", sizeBytes: 1000 });
    expect(matchRestoreFiles([a], [file("image (1).png", 1000)]).matched).toHaveLength(1);

    const wrongSize = matchRestoreFiles([a], [file("image (1).png", 1001)]);
    expect(wrongSize.matched).toEqual([]);
    expect(wrongSize.possible).toEqual([]);
    expect(wrongSize.unmatchedFiles.map((entry) => entry.name)).toEqual(["image (1).png"]);
    expect(wrongSize.unmatchedAssets).toEqual([a]);
  });

  it("prefers the exact name over a stripped one, then the first dropped", () => {
    const a = asset({ displayName: "image.png", sizeBytes: 1000 });
    const copy = file("image (1).png", 1000);
    const exact = file("image.png", 1000);
    const result = matchRestoreFiles([a], [copy, exact]);
    expect(result.matched).toHaveLength(1);
    expect(result.matched[0].file).toBe(exact);
    // The other copy is left over, not a "possible" (the asset is matched).
    expect(result.unmatchedFiles).toEqual([copy]);

    const twins = [file("image.png", 1000), file("IMAGE.png", 1000)];
    expect(matchRestoreFiles([a], twins).matched[0].file).toBe(twins[0]);
  });

  it("restores every duplicate record from one file", () => {
    const first = asset({ displayName: "logo.png", sizeBytes: 321, folderPath: "Docs" });
    const second = asset({ displayName: "logo.png", sizeBytes: 321, folderPath: "Blog" });
    const third = asset({ displayName: "logo.png", sizeBytes: 999 });
    const dropped = file("logo.png", 321);
    const result = matchRestoreFiles([first, second, third], [dropped]);
    expect(result.matched).toEqual([{ file: dropped, assets: [first, second] }]);
    expect(result.unmatchedAssets).toEqual([third]);
  });

  it("never matches on size alone; same-size files become possible matches", () => {
    const a = asset({ displayName: "scan.pdf", kind: "pdf", mimeType: "application/pdf", sizeBytes: 4242 });
    const renamed = file("Tax return 2025.pdf", 4242);
    const other = file("other.pdf", 4242);
    const result = matchRestoreFiles([a], [renamed, other]);
    expect(result.matched).toEqual([]);
    expect(result.possible).toEqual([{ asset: a, files: [renamed, other] }]);
    expect(result.unmatchedFiles).toEqual([]);
    expect(result.unmatchedAssets).toEqual([]);
  });

  it("reports files and assets that matched nothing", () => {
    const a = asset({ displayName: "a.png", sizeBytes: 10 });
    const b = asset({ displayName: "b.png", sizeBytes: 20 });
    const stray = file("c.png", 30);
    const result = matchRestoreFiles([a, b], [file("a.png", 10), stray]);
    expect(result.matched.map((entry) => entry.assets[0].id)).toEqual([a.id]);
    expect(result.unmatchedFiles).toEqual([stray]);
    expect(result.unmatchedAssets).toEqual([b]);
  });

  it("uses the last path segment and skips junk and empty files", () => {
    const a = asset({ displayName: "photo.jpg", sizeBytes: 50 });
    const result = matchRestoreFiles(
      [a],
      [file("DCIM/100/photo.jpg", 50), file(".DS_Store", 50), file("Thumbs.db", 50), file("empty.jpg", 0)],
    );
    expect(result.matched).toHaveLength(1);
    expect(result.possible).toEqual([]);
    expect(result.unmatchedFiles).toEqual([]);
  });

  it("handles empty inputs", () => {
    const a = asset();
    expect(matchRestoreFiles([], [])).toEqual({ matched: [], possible: [], unmatchedFiles: [], unmatchedAssets: [] });
    expect(matchRestoreFiles([a], [])).toEqual({ matched: [], possible: [], unmatchedFiles: [], unmatchedAssets: [a] });
    const stray = file("x.png", 1);
    expect(matchRestoreFiles([], [stray])).toEqual({ matched: [], possible: [], unmatchedFiles: [stray], unmatchedAssets: [] });
  });
});

describe("restoredTypeMatches", () => {
  it("requires the same kind and, for images and PDFs, the same type", () => {
    expect(restoredTypeMatches({ kind: "image", mimeType: "image/png" }, { kind: "image", mimeType: "image/png" })).toBe(true);
    expect(restoredTypeMatches({ kind: "image", mimeType: "image/png" }, { kind: "image", mimeType: "image/jpeg" })).toBe(false);
    expect(restoredTypeMatches({ kind: "image", mimeType: "image/png" }, { kind: "pdf", mimeType: "application/pdf" })).toBe(false);
    expect(restoredTypeMatches({ kind: "pdf", mimeType: "application/pdf" }, { kind: "pdf", mimeType: "application/pdf" })).toBe(true);
  });

  it("lets a video's container subtype differ, and any file stay a file", () => {
    expect(restoredTypeMatches({ kind: "video", mimeType: "video/quicktime" }, { kind: "video", mimeType: "video/mp4" })).toBe(true);
    expect(restoredTypeMatches({ kind: "video", mimeType: "video/mp4" }, { kind: "image", mimeType: "image/png" })).toBe(false);
    expect(restoredTypeMatches({ kind: "file", mimeType: "application/zip" }, { kind: "file", mimeType: "application/octet-stream" })).toBe(true);
    expect(restoredTypeMatches({ kind: "file", mimeType: "application/zip" }, { kind: "image", mimeType: "image/png" })).toBe(false);
  });
});

describe("renditionResetAfterRestore", () => {
  const reset = { renditionStatus: "none", renditionVersion: null };

  it("resets ready renditions whose objects are gone, and failures", () => {
    expect(renditionResetAfterRestore({ renditionStatus: "ready", renditionVersion: 2 }, false)).toEqual(reset);
    expect(renditionResetAfterRestore({ renditionStatus: "failed", renditionVersion: 2 }, false)).toEqual(reset);
    expect(renditionResetAfterRestore({ renditionStatus: "none", renditionVersion: 1 }, false)).toEqual(reset);
  });

  it("keeps renditions that still exist, and leaves untouched rows alone", () => {
    expect(renditionResetAfterRestore({ renditionStatus: "ready", renditionVersion: 2 }, true)).toBeNull();
    expect(renditionResetAfterRestore({ renditionStatus: "none", renditionVersion: null }, false)).toBeNull();
  });
});

describe("missingListText", () => {
  it("lists name, size, folder and Bin state", () => {
    const text = missingListText([
      asset({ displayName: "a.png", originalFilename: "a.png", sizeBytes: 12, folderPath: "Trips / 2025" }),
      asset({ displayName: "b.png", originalFilename: "IMG_1.PNG", sizeBytes: 3, status: "trashed" }),
    ]);
    expect(text).toContain("2 files still missing");
    expect(text).toContain("a.png\t12 bytes\tTrips / 2025");
    expect(text).toContain("b.png (uploaded as IMG_1.PNG)\t3 bytes\tAll files (in the Bin)");
  });
});

describe("checkReplacementFile", () => {
  const png = { kind: "image" as const, mimeType: "image/png", sizeBytes: 2_000_000 };

  it("passes the same size and format with nothing to confirm (a renamed copy)", () => {
    expect(checkReplacementFile(png, { name: "Screenshot 2.png", size: 2_000_000, type: "image/png" })).toEqual({
      ok: true,
      likelySame: true,
      differences: [],
    });
  });

  it("names a different size or format, for an are-you-sure", () => {
    const check = checkReplacementFile(png, { name: "shot.jpg", size: 2_500_000, type: "image/jpeg" });
    expect(check).toMatchObject({ ok: true, likelySame: false });
    expect(check.ok && check.differences).toEqual([
      "It's a JPEG file; the original was PNG.",
      "It's 2.4 MB; the original was 1.9 MB (25% larger).",
    ]);
    const smaller = checkReplacementFile(png, { name: "a.png", size: 1_990_000, type: "image/png" });
    expect(smaller.ok && smaller.differences).toEqual(["It's 1.9 MB; the original was 1.9 MB (slightly smaller)."]);
  });

  it("refuses another kind of file, but lets an unknown browser type through to the server", () => {
    expect(checkReplacementFile(png, { name: "a.pdf", size: 10, type: "application/pdf" })).toEqual({
      ok: false,
      reason: "The original is an image. Choose an image to replace it.",
    });
    expect(checkReplacementFile(png, { name: "a.heic", size: 2_000_000, type: "" })).toMatchObject({ ok: true, likelySame: true });
    expect(checkReplacementFile(png, { name: "a.png", size: 0, type: "image/png" })).toMatchObject({ ok: false });
  });

  it("takes any type for a plain file, comparing only the size", () => {
    const zip = { kind: "file" as const, mimeType: "application/zip", sizeBytes: 500 };
    expect(checkReplacementFile(zip, { name: "b.7z", size: 500, type: "application/x-7z-compressed" })).toMatchObject({
      ok: true,
      likelySame: true,
    });
  });

  it("labels formats briefly", () => {
    expect(formatLabel("image/jpeg")).toBe("JPEG");
    expect(formatLabel("video/quicktime")).toBe("MOV");
    expect(formatLabel("application/pdf")).toBe("PDF");
  });
});
