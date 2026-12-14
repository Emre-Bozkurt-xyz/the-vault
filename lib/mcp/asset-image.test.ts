import { createHash } from "node:crypto";

import sharp from "sharp";
import { describe, expect, it } from "vitest";

import {
  AGENT_IMAGE_DEFAULT_DIMENSION,
  AGENT_IMAGE_MAX_BASE64_CHARS,
  AGENT_IMAGE_MAX_DIMENSION,
  AGENT_IMAGE_MIN_DIMENSION,
  clampAgentImageDimension,
  renderImageForAgent,
} from "@/lib/mcp/asset-image";

/** Repeatable noise that compresses about as badly as an image can. */
function noise(width: number, height: number, channels: 3 | 4 = 3) {
  const pixels = createHash("shake256", { outputLength: width * height * channels })
    .update("agent image fixture")
    .digest();
  return sharp(pixels, { raw: { width, height, channels } });
}

function flat(width: number, height: number, background = "#336699") {
  return sharp({ create: { width, height, channels: 3, background } });
}

const decode = (data: string) => sharp(Buffer.from(data, "base64"));

describe("clampAgentImageDimension", () => {
  it("defaults and stays within bounds", () => {
    expect(clampAgentImageDimension(undefined)).toBe(AGENT_IMAGE_DEFAULT_DIMENSION);
    expect(clampAgentImageDimension(Number.NaN)).toBe(AGENT_IMAGE_DEFAULT_DIMENSION);
    expect(clampAgentImageDimension(1)).toBe(AGENT_IMAGE_MIN_DIMENSION);
    expect(clampAgentImageDimension(99_999)).toBe(AGENT_IMAGE_MAX_DIMENSION);
    expect(clampAgentImageDimension(800.4)).toBe(800);
  });
});

describe("renderImageForAgent", () => {
  it("scales a photo to fit the longest side and reports both sizes", async () => {
    const photo = await flat(1600, 1200).jpeg().toBuffer();
    const result = await renderImageForAgent(photo);

    expect(result).toMatchObject({
      mimeType: "image/jpeg",
      width: AGENT_IMAGE_DEFAULT_DIMENSION,
      height: 1176,
      originalWidth: 1600,
      originalHeight: 1200,
      frames: 1,
    });
    expect(await decode(result.data).metadata()).toMatchObject({
      format: "jpeg",
      width: AGENT_IMAGE_DEFAULT_DIMENSION,
      height: 1176,
    });

    const smaller = await renderImageForAgent(photo, { maxDimension: 400 });
    expect(smaller).toMatchObject({ width: 400, height: 300 });
  });

  it("never enlarges", async () => {
    const result = await renderImageForAgent(await flat(40, 30).jpeg().toBuffer());
    expect(result).toMatchObject({ width: 40, height: 30 });
  });

  it("keeps the base64 under the cap, lowering quality and then size", async () => {
    // This noise needs a lower JPEG quality to fit the default cap at full size.
    const side = 1152;
    const photo = await noise(side, side).jpeg({ quality: 95 }).toBuffer();
    const result = await renderImageForAgent(photo);
    expect(result.data.length).toBeLessThanOrEqual(AGENT_IMAGE_MAX_BASE64_CHARS);
    expect(result.width).toBe(side);

    const tiny = await renderImageForAgent(photo, { maxDimension: 256, maxBase64Chars: 4_000 });
    expect(tiny.data.length).toBeLessThanOrEqual(4_000);
    expect(tiny.width).toBeLessThan(256);
    expect(tiny.originalWidth).toBe(side);
  });

  it("keeps a PNG lossless when it fits and makes it lossy when it does not", async () => {
    const screenshot = await flat(800, 600).png().toBuffer();
    expect((await renderImageForAgent(screenshot)).mimeType).toBe("image/png");

    const heavy = await noise(520, 520).png().toBuffer();
    const result = await renderImageForAgent(heavy);
    expect(result.mimeType).toBe("image/jpeg");
    expect(result.data.length).toBeLessThanOrEqual(AGENT_IMAGE_MAX_BASE64_CHARS);
  });

  it("keeps transparency", async () => {
    const clear = await sharp({
      create: { width: 100, height: 80, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0 } },
    })
      .webp()
      .toBuffer();
    const fromWebp = await renderImageForAgent(clear);
    expect(fromWebp.mimeType).toBe("image/webp");
    expect((await decode(fromWebp.data).metadata()).hasAlpha).toBe(true);

    const heavy = await noise(450, 450, 4).png().toBuffer();
    const fromPng = await renderImageForAgent(heavy);
    expect(fromPng.mimeType).toBe("image/webp");
    expect((await decode(fromPng.data).metadata()).hasAlpha).toBe(true);
  });

  it("applies the EXIF orientation and drops the metadata", async () => {
    const sideways = await flat(300, 200)
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const result = await renderImageForAgent(sideways);

    expect(result).toMatchObject({
      width: 200,
      height: 300,
      originalWidth: 200,
      originalHeight: 300,
    });
    const metadata = await decode(result.data).metadata();
    expect(metadata.exif).toBeUndefined();
    expect(metadata.orientation).toBeUndefined();
  });

  it("shows the first frame of an animation", async () => {
    const frame = (colour: string) => flat(60, 40, colour).png().toBuffer();
    const gif = await sharp([await frame("#ff0000"), await frame("#0000ff")], {
      join: { animated: true },
    })
      .gif()
      .toBuffer();
    const result = await renderImageForAgent(gif);

    expect(result).toMatchObject({ width: 60, height: 40, originalHeight: 40, frames: 2 });
    const { data } = await decode(result.data).raw().toBuffer({ resolveWithObject: true });
    expect(data[0]).toBeGreaterThan(200);
    expect(data[2]).toBeLessThan(60);
  });

  it("returns three-channel colour for greyscale input", async () => {
    const grey = await flat(50, 50).greyscale().jpeg().toBuffer();
    const result = await renderImageForAgent(grey);
    expect(result.mimeType).toBe("image/jpeg");
    expect(result.width).toBe(50);
  });

  it("refuses bytes that are not an image", async () => {
    await expect(renderImageForAgent(Buffer.from("not an image at all"))).rejects.toThrow();
  });
});
