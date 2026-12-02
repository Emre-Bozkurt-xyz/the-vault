/**
 * "Restore missing files": the pure rules, shared by the server (which assets
 * lost their bytes, whether a restored object is the right kind of file, what
 * to reset afterwards) and the browser (which dropped file belongs to which
 * missing asset). Client-safe and dependency-free so all of it is unit-tested.
 *
 * Background: on 2026-12-02 every object in the production bucket was deleted
 * while every asset row survived. A restore puts the owner's own copy of a
 * file back under the existing row's `storage_key`, so embeds, folders and
 * share links work again unchanged. See `server/asset-restore.ts` for the
 * safety checks around the upload itself.
 */

import type { AssetKind } from "@/db/schema";
import { isIgnoredUploadFile } from "@/lib/asset-folders";

/**
 * Statuses whose bytes should exist in storage, so a missing object is a
 * missing file: live assets and the Bin. Mirrors `STORED_ASSET_STATUSES` in
 * `lib/asset-lifecycle.ts` (asserted in the tests). `pending` is an upload in
 * flight (its object may legitimately not exist yet), and `failed`/`deleted`
 * never have bytes.
 */
export const RESTORABLE_ASSET_STATUSES = ["ready", "trashed"] as const;
export type RestorableAssetStatus = (typeof RESTORABLE_ASSET_STATUSES)[number];

/** One asset whose stored object is gone, as the restore dialog lists it. */
export type MissingAsset = {
  id: string;
  displayName: string;
  /** The name the file had when it was uploaded (before any rename). */
  originalFilename: string;
  sizeBytes: number;
  kind: AssetKind;
  mimeType: string;
  folderId: string | null;
  /** "Trips / 2025", or null at the library root. */
  folderPath: string | null;
  status: RestorableAssetStatus;
  createdAt: string;
};

/** The prefix every original of `userId` lives under (`buildObjectKey`). */
export function userAssetPrefix(userId: string) {
  return `users/${userId}/assets/`;
}

/**
 * Which of a user's assets have no object in the bucket. `presentKeys` is the
 * result of listing `prefix` (one paginated ListObjectsV2, not a HEAD per
 * asset). Assets whose key is not under `prefix` cannot be judged from that
 * listing and are never offered for restore (a restore only ever writes inside
 * the owner's own prefix); they come back in `outsidePrefix` for logging.
 */
export function diffMissingAssets<T extends { storageKey: string; status: string }>(
  assets: readonly T[],
  presentKeys: ReadonlySet<string>,
  prefix: string,
) {
  const missing: T[] = [];
  const outsidePrefix: T[] = [];

  for (const asset of assets) {
    if (!(RESTORABLE_ASSET_STATUSES as readonly string[]).includes(asset.status)) continue;
    if (!isRestorableKey(asset.storageKey, prefix)) {
      outsidePrefix.push(asset);
      continue;
    }
    if (!presentKeys.has(asset.storageKey)) missing.push(asset);
  }

  return { missing, outsidePrefix };
}

/** A key a restore may write: directly inside the owner's originals prefix. */
export function isRestorableKey(key: string, prefix: string) {
  if (!prefix.endsWith("/") || !key.startsWith(prefix)) return false;
  const rest = key.slice(prefix.length);
  return rest.length > 0 && !rest.includes("/") && !rest.includes("\\") && rest !== "." && rest !== "..";
}

// ---------------------------------------------------------------------------
// Matching dropped files to missing assets (browser)
// ---------------------------------------------------------------------------

/** What the matcher needs from a dropped file (a `File` satisfies it). */
export type RestoreCandidateFile = { name: string; size: number };

export type RestoreMatch<F extends RestoreCandidateFile> = {
  file: F;
  /** Every missing asset this file restores (the same file embedded twice). */
  assets: MissingAsset[];
};

export type RestorePossibleMatch<F extends RestoreCandidateFile> = {
  asset: MissingAsset;
  /** Dropped files of exactly this size whose name differs. The user picks. */
  files: F[];
};

export type RestoreMatchResult<F extends RestoreCandidateFile> = {
  /** Same size and same name: restored unless the user unticks them. */
  matched: RestoreMatch<F>[];
  /** Same size only: never restored unless the user ticks one. */
  possible: RestorePossibleMatch<F>[];
  /** Dropped files that fit no missing asset at all. */
  unmatchedFiles: F[];
  /** Missing assets with no matching or possible file. */
  unmatchedAssets: MissingAsset[];
};

/** How names compare: Unicode-normalized (macOS hands out NFD), trimmed, case-insensitive. */
export function normalizeRestoreName(name: string) {
  return name.normalize("NFC").trim().toLowerCase();
}

/**
 * The name without a browser's duplicate-download suffix: `image (1).png` →
 * `image.png`, `report(2).pdf` → `report.pdf`, `clip (3).tar.gz` →
 * `clip.tar.gz`. Null when there is no such suffix.
 */
export function stripDuplicateSuffix(name: string): string | null {
  const match = /^(.*?\S) ?\(\d{1,4}\)((?:\.[^\s().]+)*)$/.exec(name.trim());
  if (!match) return null;
  return `${match[1]}${match[2]}`;
}

/**
 * Pairs dropped files with missing assets.
 *
 * - A file matches when its byte size equals the asset's exactly AND its name
 *   equals the asset's display name or original filename (normalized). The
 *   name with a duplicate suffix stripped (`image (1).png`) counts too, but
 *   only ever together with the size.
 * - Several missing assets with the same name and size (one file embedded
 *   more than once) are all restored from one dropped file.
 * - Each asset takes one file: an exact name beats a stripped-suffix name,
 *   then the first file dropped.
 * - Size alone never matches. A still-unmatched asset with same-size files
 *   lists them under `possible`, for the user to tick.
 */
export function matchRestoreFiles<F extends RestoreCandidateFile>(
  missing: readonly MissingAsset[],
  dropped: readonly F[],
): RestoreMatchResult<F> {
  const files = dropped.filter((file) => file.size > 0 && !isIgnoredUploadFile(baseName(file.name)));

  // Best file per asset: [file, score], lower score is better.
  const best = new Map<string, { file: F; score: number; order: number }>();
  files.forEach((file, order) => {
    const exact = normalizeRestoreName(baseName(file.name));
    const stripped = stripDuplicateSuffix(baseName(file.name));
    const strippedKey = stripped ? normalizeRestoreName(stripped) : null;

    for (const asset of missing) {
      if (asset.sizeBytes !== file.size) continue;
      const names = assetNames(asset);
      const score = names.has(exact) ? 0 : strippedKey && names.has(strippedKey) ? 1 : null;
      if (score === null) continue;
      const current = best.get(asset.id);
      if (!current || score < current.score || (score === current.score && order < current.order)) {
        best.set(asset.id, { file, score, order });
      }
    }
  });

  const matchedByFile = new Map<F, MissingAsset[]>();
  for (const asset of missing) {
    const choice = best.get(asset.id);
    if (!choice) continue;
    matchedByFile.set(choice.file, [...(matchedByFile.get(choice.file) ?? []), asset]);
  }
  const matched = [...matchedByFile].map(([file, assets]) => ({ file, assets }));

  const possible: RestorePossibleMatch<F>[] = [];
  const unmatchedAssets: MissingAsset[] = [];
  for (const asset of missing) {
    if (best.has(asset.id)) continue;
    const sameSize = files.filter((file) => file.size === asset.sizeBytes);
    if (sameSize.length > 0) possible.push({ asset, files: sameSize });
    else unmatchedAssets.push(asset);
  }

  const used = new Set<F>([...matchedByFile.keys(), ...possible.flatMap((entry) => entry.files)]);
  const unmatchedFiles = files.filter((file) => !used.has(file));

  return { matched, possible, unmatchedFiles, unmatchedAssets };
}

function assetNames(asset: MissingAsset) {
  return new Set([normalizeRestoreName(asset.displayName), normalizeRestoreName(asset.originalFilename)]);
}

/** A folder drop's `relativePath` or a picked file's name: the last segment. */
function baseName(name: string) {
  return name.split(/[/\\]/).pop() ?? name;
}

// ---------------------------------------------------------------------------
// Server-side verification and follow-up
// ---------------------------------------------------------------------------

/**
 * Whether the bytes that landed are the same kind of file the asset row says
 * it is, from `classifyAssetBytes` on the stored object's first bytes:
 *
 * - the kind must be the same (an image stays an image, a PDF a PDF);
 * - images must also be the same format (`image/png` stays `image/png`), since
 *   decoding and delivery follow the stored type;
 * - videos may differ in container subtype (`video/mp4` vs `video/quicktime`:
 *   the same camera file can sniff either way across `file-type` versions);
 * - `file` assets (any type, served only as a sandboxed download) need only
 *   stay `file`.
 */
export function restoredTypeMatches(
  record: { kind: AssetKind; mimeType: string },
  detected: { kind: AssetKind; mimeType: string },
) {
  if (record.kind !== detected.kind) return false;
  switch (record.kind) {
    case "image":
    case "pdf":
      return record.mimeType === detected.mimeType;
    case "video":
      return detected.mimeType.startsWith("video/");
    case "file":
      return true;
  }
}

/**
 * What to change in the rendition columns once an asset's bytes are back, or
 * null to leave them alone. Renditions (image thumbnails, video posters) are
 * derived from the bytes; after the incident their objects were gone too, and
 * a status of `ready` would point at nothing, while `failed` may only record
 * that the original was missing when the server tried (ffmpeg on a deleted
 * video). Resetting to `none` makes images render again (on the next request,
 * or right away) and makes videos eligible for the browser's poster capture
 * and the server's ffmpeg fallback. Kept only when the status is `ready` and
 * its objects are verifiably still there.
 */
export function renditionResetAfterRestore(
  asset: { renditionStatus: "none" | "ready" | "failed"; renditionVersion: number | null },
  renditionObjectsPresent: boolean,
): { renditionStatus: "none"; renditionVersion: null } | null {
  if (asset.renditionStatus === "ready" && renditionObjectsPresent) return null;
  if (asset.renditionStatus === "none" && asset.renditionVersion === null) return null;
  return { renditionStatus: "none", renditionVersion: null };
}

// ---------------------------------------------------------------------------
// Wording
// ---------------------------------------------------------------------------

export function fileCount(count: number) {
  return `${count.toLocaleString("en-US")} ${count === 1 ? "file" : "files"}`;
}

/** Plain-text list of what is still missing, for copying or downloading. */
export function missingListText(assets: readonly MissingAsset[]) {
  const lines = assets.map((asset) => {
    const where = asset.folderPath ?? "All files";
    const bin = asset.status === "trashed" ? " (in the Bin)" : "";
    const original =
      normalizeRestoreName(asset.originalFilename) !== normalizeRestoreName(asset.displayName)
        ? ` (uploaded as ${asset.originalFilename})`
        : "";
    return `${asset.displayName}${original}\t${asset.sizeBytes} bytes\t${where}${bin}`;
  });
  return [`${fileCount(assets.length)} still missing their contents:`, "", ...lines, ""].join("\n");
}
