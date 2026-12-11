import sharp from "sharp";

import { RENDITION_MAX_INPUT_PIXELS } from "@/lib/asset-renditions";

/**
 * Turns a stored image into a copy small enough to hand an agent (MCP
 * `read_asset`): the longest side fits `maxDimension` and the base64 text stays
 * under `maxBase64Chars`, so a phone photo does not fill the agent's context.
 * The copy carries no metadata (EXIF, GPS) and only the first frame of an
 * animation.
 */

/** Longest side by default: about the largest a vision model reads unscaled. */
export const AGENT_IMAGE_DEFAULT_DIMENSION = 1568;
export const AGENT_IMAGE_MIN_DIMENSION = 64;
export const AGENT_IMAGE_MAX_DIMENSION = 2048;
/** About 1 MB of base64, the encoded size an MCP client can take in one result. */
export const AGENT_IMAGE_MAX_BASE64_CHARS = 1_000_000;

/** Tried in order at one size before the image is made smaller. */
const LOSSY_QUALITIES = [85, 70, 55];
const SHRINK_FACTOR = 0.75;

export type AgentImage = {
  /** Base64, without a `data:` prefix. */
  data: string;
  mimeType: "image/png" | "image/jpeg" | "image/webp";
  width: number;
  height: number;
  /** Size of the original as displayed, i.e. after EXIF orientation. */
  originalWidth: number;
  originalHeight: number;
  /** Frames in the original; more than one means only the first was kept. */
  frames: number;
};

export function clampAgentImageDimension(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return AGENT_IMAGE_DEFAULT_DIMENSION;
  }

  return Math.min(
    AGENT_IMAGE_MAX_DIMENSION,
    Math.max(AGENT_IMAGE_MIN_DIMENSION, Math.round(value)),
  );
}

const base64Length = (bytes: number) => Math.ceil(bytes / 3) * 4;

/**
 * Throws when the bytes are not a decodable image or are over the pixel limit.
 * PNG sources (screenshots, diagrams) stay lossless when that fits the cap, so
 * their text stays sharp; everything else becomes JPEG, or WebP when it has
 * transparency.
 */
export async function renderImageForAgent(
  bytes: Buffer | Uint8Array,
  options: { maxDimension?: number; maxBase64Chars?: number } = {},
): Promise<AgentImage> {
  const maxDimension = clampAgentImageDimension(options.maxDimension);
  const maxBase64Chars = options.maxBase64Chars ?? AGENT_IMAGE_MAX_BASE64_CHARS;
  const inputOptions = {
    limitInputPixels: RENDITION_MAX_INPUT_PIXELS,
    // Camera files are sometimes slightly truncated; render what decodes.
    failOn: "error" as const,
  };

  const metadata = await sharp(bytes, inputOptions).metadata();
  if (!metadata.width || !metadata.height) {
    throw new Error("Image has no dimensions.");
  }

  // EXIF orientations 5-8 are rotated a quarter turn: width and height swap.
  const quarterTurn = (metadata.orientation ?? 1) >= 5;
  const originalWidth = quarterTurn ? metadata.height : metadata.width;
  const originalHeight = quarterTurn ? metadata.width : metadata.height;

  // Decode and scale once; every encoding attempt starts from these pixels.
  const decoded = await sharp(bytes, inputOptions)
    .rotate()
    .resize({
      width: maxDimension,
      height: maxDimension,
      fit: "inside",
      withoutEnlargement: true,
    })
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });

  const raw = {
    width: decoded.info.width,
    height: decoded.info.height,
    channels: decoded.info.channels,
  };
  const hasAlpha = raw.channels === 2 || raw.channels === 4;
  const lossyType = hasAlpha ? ("image/webp" as const) : ("image/jpeg" as const);
  let lossless = metadata.format === "png";

  for (let side = Math.max(raw.width, raw.height); side >= 1; ) {
    const scaled = () =>
      sharp(decoded.data, { raw }).resize({
        width: side,
        height: side,
        fit: "inside",
        withoutEnlargement: true,
      });

    const attempts = [
      ...(lossless
        ? [{ mimeType: "image/png" as const, pipeline: scaled().png({ compressionLevel: 9 }) }]
        : []),
      ...LOSSY_QUALITIES.map((quality) => ({
        mimeType: lossyType,
        pipeline: hasAlpha
          ? scaled().webp({ quality })
          : scaled().jpeg({ quality }),
      })),
    ];

    for (const attempt of attempts) {
      const { data, info } = await attempt.pipeline.toBuffer({ resolveWithObject: true });

      if (base64Length(data.length) <= maxBase64Chars) {
        return {
          data: data.toString("base64"),
          mimeType: attempt.mimeType,
          width: info.width,
          height: info.height,
          originalWidth,
          originalHeight,
          frames: metadata.pages ?? 1,
        };
      }
    }

    // Lossless did not fit at full size: do not pay for it again smaller.
    lossless = false;
    side = Math.floor(side * SHRINK_FACTOR);
  }

  throw new Error("Image cannot be made small enough.");
}
