import { HEIC_MIME_TYPE, supportsRenditions } from "@/lib/asset-renditions";
import { renderImageForAgent, type AgentImage } from "@/lib/mcp/asset-image";
import { failure, image, json, type ToolResult } from "@/lib/mcp/tool-result";
import { getAssetObject } from "@/lib/storage/r2";
import { getReadableAssetThroughAnyDocument } from "@/server/assets";
import { isUserActiveById } from "@/server/authz";
import { decodeHeic } from "@/server/heic-decode";

/**
 * Behind the MCP `read_asset` tool. Who may see what is decided entirely by
 * `getReadableAssetThroughAnyDocument` (the browser's own rule); nothing here
 * touches storage before that says yes.
 */

/** Said for a missing asset and a forbidden one alike. */
export const ASSET_NOT_FOUND_MESSAGE = "Asset not found or you do not have access.";

/**
 * The largest stored image read into memory to be scaled down. Above the
 * default upload cap; only an admin-raised cap allows bigger images.
 */
export const MAX_SOURCE_IMAGE_BYTES = 64 * 1024 * 1024;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const REFERENCE_PATTERNS = [
  new RegExp(`^(?:asset:)?(${UUID})$`, "i"),
  new RegExp(`^!?\\[\\[asset:(${UUID})(?:\\|[^\\]\\n]*)?\\]\\](?:\\{[^}\\n]*\\})?$`, "i"),
];

/** The asset id in an id, `asset:<id>` or a whole `![[asset:<id>|…]]` embed. */
export function parseAssetReference(value: string): string | null {
  const trimmed = value.trim();

  for (const pattern of REFERENCE_PATTERNS) {
    const match = pattern.exec(trimmed);
    if (match) return match[1].toLowerCase();
  }

  return null;
}

export async function readAssetForAgent(input: {
  userId: string;
  reference: string;
  maxDimension?: number;
}): Promise<ToolResult> {
  const assetId = parseAssetReference(input.reference);

  if (!assetId) {
    return failure(
      "Not an asset id. Pass the id from search_assets, or the one in an embed (asset:<id>).",
    );
  }

  // The browser's content route treats a banned user as signed out. The MCP
  // token check already refuses banned users (`resolveAccessToken`); this is a
  // second check because image bytes are the most sensitive thing MCP returns.
  const asset = (await isUserActiveById(input.userId))
    ? await getReadableAssetThroughAnyDocument({ assetId, userId: input.userId })
    : null;

  if (!asset) {
    return failure(ASSET_NOT_FOUND_MESSAGE);
  }

  const details = {
    id: asset.id,
    name: asset.displayName,
    kind: asset.kind,
    mimeType: asset.mimeType,
    sizeBytes: asset.sizeBytes,
    altText: asset.altText ?? null,
    // The app shows a description to the owner and, for public assets, in the
    // gallery; not to someone who only sees the file inside a shared document.
    ...(asset.ownerId === input.userId || asset.visibility === "public"
      ? { description: asset.description ?? null }
      : {}),
    originalDimensions:
      asset.width && asset.height ? { width: asset.width, height: asset.height } : null,
  };
  const withoutImage = (note: string) => json({ ...details, note });

  // Only the image types the app itself decodes; never a PDF, video or an
  // arbitrary upload.
  if (!supportsRenditions(asset)) {
    return withoutImage(
      "Only images can be returned for now (PNG, JPEG, WebP, GIF, HEIC), so this is the metadata only.",
    );
  }

  if (asset.sizeBytes > MAX_SOURCE_IMAGE_BYTES) {
    return withoutImage("This image is too large to preview, so this is the metadata only.");
  }

  let bytes: Uint8Array | null;
  try {
    bytes = await readStoredBytes(asset.storageKey);
  } catch (error) {
    // Storage errors name buckets and keys; keep them in the server log.
    console.error("[mcp] read_asset could not read storage", { assetId, error });
    return failure("Could not read the asset's file right now. Try again shortly.");
  }

  if (!bytes) {
    return failure("The asset's file is missing from storage.");
  }

  let rendered: AgentImage;
  try {
    const picture = asset.mimeType === HEIC_MIME_TYPE ? await decodeHeic(bytes) : bytes;
    rendered = await renderImageForAgent(picture, { maxDimension: input.maxDimension });
  } catch (error) {
    console.warn("[mcp] read_asset could not render", { assetId, error });
    return withoutImage("This image could not be decoded, so this is the metadata only.");
  }

  return image(rendered.data, rendered.mimeType, {
    ...details,
    originalDimensions: { width: rendered.originalWidth, height: rendered.originalHeight },
    returned: {
      width: rendered.width,
      height: rendered.height,
      mimeType: rendered.mimeType,
    },
    ...(rendered.frames > 1
      ? { note: `Animated (${rendered.frames} frames); only the first is shown.` }
      : {}),
  });
}

/** Null when the object is gone (a manual bucket cleanup, another bucket). */
async function readStoredBytes(key: string): Promise<Uint8Array | null> {
  const object = await getAssetObject(key).catch((error: unknown) => {
    if (error instanceof Error && error.name === "NoSuchKey") return null;
    throw error;
  });

  return object?.Body ? object.Body.transformToByteArray() : null;
}
