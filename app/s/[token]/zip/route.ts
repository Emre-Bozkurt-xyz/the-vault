import { PassThrough, Readable } from "node:stream";

import { ZipFile } from "yazl";

import type { ZipNotice } from "@/lib/bulk-download";
import { checkRateLimit } from "@/lib/rate-limit";
import { getAssetObject } from "@/lib/storage/r2";
import { zipEntryNames, zipFileName } from "@/lib/zip-names";
import {
  MAX_SELECTED_ZIP_FILES,
  MAX_ZIP_FILES,
  listSharedFilesByIds,
  listSharedSubtreeFiles,
  resolveShareToken,
  sharedFolderName,
  type ResolvedShare,
} from "@/server/asset-share-links";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ token: string }> };
type ZipSource = { id: string; displayName: string; storageKey: string; sizeBytes: number; path: string };
type FolderShare = ResolvedShare & { folder: NonNullable<ResolvedShare["folder"]> };

/**
 * "Download all" for a shared folder (`?f=` for a subfolder inside it): a zip
 * streamed straight from storage, one file at a time, never buffered whole.
 * Stored, not compressed — photos and videos are compressed already. yazl
 * switches to ZIP64 when needed, so multi-gigabyte events work. Needs the
 * link's "allow downloads".
 *
 * The share page reaches this with a plain link or form, never a script, so
 * a failure answers with a redirect back to the page (`?zip=<code>`), which
 * explains it in a sentence, rather than an error body the browser would
 * show bare or save as a broken file.
 */
export async function GET(request: Request, context: RouteContext) {
  const { token } = await context.params;
  const folderParam = new URL(request.url).searchParams.get("f");
  const opened = await openShare(request, token);
  if (opened === null) return backToPage(request, token, folderParam, null);
  if (typeof opened === "string") return backToPage(request, token, folderParam, opened);

  const folderId = folderParam || opened.folder.id;
  const files = await listSharedSubtreeFiles(opened, folderId);
  if (!files) return backToPage(request, token, null, "gone");
  if (files.length > MAX_ZIP_FILES) return backToPage(request, token, folderParam, "large");
  return streamZip(files, zipFileName(await sharedFolderName(opened, folderId)));
}

/**
 * "Download selected as .zip": a form post of `ids` (and `f`, the folder the
 * visitor is in). Only files directly in that folder are included; anything
 * else named is left out, never an error that would tell ids apart.
 */
export async function POST(request: Request, context: RouteContext) {
  const { token } = await context.params;
  const form = await request.formData().catch(() => null);
  const folderValue = form?.get("f");
  const folderParam = typeof folderValue === "string" && folderValue ? folderValue : null;
  const opened = await openShare(request, token);
  if (opened === null) return backToPage(request, token, folderParam, null);
  if (typeof opened === "string") return backToPage(request, token, folderParam, opened);

  const folderId = folderParam ?? opened.folder.id;
  const ids = (form?.getAll("ids") ?? []).filter((value): value is string => typeof value === "string");
  if (ids.length > MAX_SELECTED_ZIP_FILES) return backToPage(request, token, folderParam, "large");
  const files = await listSharedFilesByIds(opened, folderId, ids);
  if (!files || files.length === 0) return backToPage(request, token, folderParam, "gone");
  const folderName = await sharedFolderName(opened, folderId);
  return streamZip(files, zipFileName(`${folderName} (${files.length} selected)`));
}

/** The folder share this token names (downloads allowed), a notice, or null. */
async function openShare(request: Request, token: string): Promise<FolderShare | ZipNotice | null> {
  const address =
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown";
  const share = await resolveShareToken(token);
  if (!share?.folder || !share.link.allowDownload) return null;
  if (!checkRateLimit(`share-zip:${share.link.id}:${address}`, 10, 60 * 60 * 1000).ok) return "busy";
  return { ...share, folder: share.folder };
}

/**
 * Back to the share page, saying why. Without a notice (the link itself
 * doesn't work, or has no downloads) the page shows what it shows anyone.
 */
function backToPage(request: Request, token: string, folderId: string | null, notice: ZipNotice | null) {
  const target = new URL(`/s/${encodeURIComponent(token)}`, request.url);
  if (folderId) target.searchParams.set("f", folderId);
  if (notice) target.searchParams.set("zip", notice);
  return new Response(null, {
    status: 303,
    headers: { Location: `${target.pathname}${target.search}`, "Cache-Control": "no-store" },
  });
}

function streamZip(files: readonly ZipSource[], name: string) {
  const zip = new ZipFile();
  for (const entry of zipEntryNames(files)) {
    // Fetched only when the zip reaches this entry, not all at once.
    zip.addReadStreamLazy(entry.name, { size: entry.sizeBytes, compress: false }, (callback) => {
      getAssetObject(entry.storageKey)
        .then((object) => {
          const body = object.Body as { transformToWebStream?: () => ReadableStream } | undefined;
          if (!body?.transformToWebStream) throw new Error("Missing object body.");
          callback(null, Readable.fromWeb(body.transformToWebStream() as never));
        })
        .catch((error: unknown) => {
          console.error("[share-zip] could not read a file", { assetId: entry.id, error });
          callback(error, new PassThrough());
        });
    });
  }
  zip.end();

  return new Response(Readable.toWeb(zip.outputStream as Readable) as ReadableStream, {
    headers: {
      "Content-Type": "application/zip",
      // ASCII fallback plus the real (UTF-8) name for browsers that read it.
      "Content-Disposition": `attachment; filename="${name.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
