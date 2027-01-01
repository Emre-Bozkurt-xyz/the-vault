import "server-only";

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { VideoDecodeError, runMediaTool } from "@/server/video-frames";

/**
 * HEIC photos (iPhones, some Androids) as PNG. The sharp build we use reads
 * their header but not the picture, which is HEVC; ffmpeg, already in the
 * image for video posters, decodes it, joins the tiles phones split a photo
 * into and turns it upright.
 *
 * ffmpeg has to seek in the file, so it goes through a private temporary
 * file, with the demuxer fixed and only local files allowed. The caller checks
 * the pixel count first. Rejects with `VideoToolMissingError` where ffmpeg is
 * not installed and `VideoDecodeError` when it can't read the picture.
 */
export async function decodeHeic(bytes: Buffer | Uint8Array): Promise<Buffer> {
  const directory = await mkdtemp(join(tmpdir(), "vault-heic-"));
  try {
    const path = join(directory, "photo.heic");
    await writeFile(path, bytes);
    const png = await runMediaTool(
      process.env.FFMPEG_PATH || "ffmpeg",
      [
        "-v", "error",
        "-nostdin",
        "-protocol_whitelist", "file,pipe",
        "-f", "mov",
        "-i", path,
        "-frames:v", "1",
        "-an", "-sn", "-dn",
        "-f", "image2pipe",
        "-c:v", "png",
        // Thrown away after resizing: speed over size.
        "-compression_level", "1",
        "pipe:1",
      ],
      MAX_PNG_BYTES,
    );
    if (png.length === 0) throw new VideoDecodeError("ffmpeg produced no picture.");
    return withoutExif(png);
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** A 48-megapixel phone photo is about 80 MB as a lightly compressed PNG. */
const MAX_PNG_BYTES = 256 * 1024 * 1024;

const PNG_SIGNATURE_BYTES = 8;

/**
 * Drops the EXIF ffmpeg copies over. The picture is upright already, and the
 * orientation in there would turn it a second time.
 */
function withoutExif(png: Buffer) {
  const kept = [png.subarray(0, PNG_SIGNATURE_BYTES)];
  let offset = PNG_SIGNATURE_BYTES;
  while (offset + 12 <= png.length) {
    const end = offset + 12 + png.readUInt32BE(offset);
    if (png.toString("latin1", offset + 4, offset + 8) !== "eXIf") kept.push(png.subarray(offset, end));
    offset = end;
  }
  return Buffer.concat(kept);
}
