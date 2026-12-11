import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ASSET_NOT_FOUND_MESSAGE,
  MAX_SOURCE_IMAGE_BYTES,
  parseAssetReference,
  readAssetForAgent,
} from "@/lib/mcp/read-asset";

const mocks = vi.hoisted(() => ({
  find: vi.fn(),
  isActive: vi.fn(),
  getObject: vi.fn(),
}));

vi.mock("@/server/assets", () => ({
  getReadableAssetThroughAnyDocument: mocks.find,
}));
vi.mock("@/server/authz", () => ({ isUserActiveById: mocks.isActive }));
vi.mock("@/lib/storage/r2", () => ({ getAssetObject: mocks.getObject }));

const ID = "11111111-2222-4333-8444-55555555aaaa";
const OWNER = "owner-1";
const OTHER = "user-2";

function asset(extra: Record<string, unknown> = {}) {
  return {
    id: ID,
    ownerId: OWNER,
    storageKey: `users/${OWNER}/assets/${ID}.jpg`,
    displayName: "Holiday.jpg",
    kind: "image",
    mimeType: "image/jpeg",
    sizeBytes: 1000,
    visibility: "private",
    status: "ready",
    altText: "A beach",
    description: "Private note about the trip",
    width: 3000,
    height: 2000,
    ...extra,
  };
}

function stored(bytes: Buffer) {
  return { Body: { transformToByteArray: async () => new Uint8Array(bytes) } };
}

function read(reference = ID, userId = OWNER, maxDimension?: number) {
  return readAssetForAgent({ userId, reference, maxDimension });
}

/** The JSON text block of a result. */
function details(result: Awaited<ReturnType<typeof read>>) {
  const block = result.content.at(-1);
  if (block?.type !== "text") throw new Error("No text block.");
  return JSON.parse(block.text) as Record<string, unknown>;
}

const hasImage = (result: Awaited<ReturnType<typeof read>>) =>
  result.content.some((block) => block.type === "image");

let jpeg: Buffer;

beforeEach(async () => {
  jpeg = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: "#abc" } })
    .jpeg()
    .toBuffer();
  mocks.isActive.mockResolvedValue(true);
  mocks.find.mockResolvedValue(asset());
  mocks.getObject.mockImplementation(async () => stored(jpeg));
});

afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe("parseAssetReference", () => {
  it("takes an id, asset:<id> or a whole embed", () => {
    for (const value of [
      ID,
      ` ${ID.toUpperCase()} `,
      `asset:${ID}`,
      `![[asset:${ID}]]`,
      `![[asset:${ID}|My photo]]`,
      `![[asset:${ID}|My photo]]{layout=block width=large}`,
      `[[asset:${ID}]]`,
    ]) {
      expect(parseAssetReference(value), value).toBe(ID);
    }
  });

  it("refuses anything else", () => {
    for (const value of [
      "",
      "photo.jpg",
      `doc:${ID}`,
      ID.slice(0, -1),
      `${ID}/../x`,
      `see ![[asset:${ID}]]`,
      `/api/assets/${ID}/content`,
      `![[asset:${ID}]] ![[asset:${ID}]]`,
    ]) {
      expect(parseAssetReference(value), value).toBeNull();
    }
  });
});

describe("readAssetForAgent", () => {
  it("answers an inaccessible or missing asset the same way, without touching storage", async () => {
    mocks.find.mockResolvedValue(null);
    const result = await read(ID, OTHER);

    expect(result).toEqual({
      content: [{ type: "text", text: ASSET_NOT_FOUND_MESSAGE }],
      isError: true,
    });
    expect(mocks.find).toHaveBeenCalledWith({ assetId: ID, userId: OTHER });
    expect(mocks.getObject).not.toHaveBeenCalled();
  });

  it("gives a banned user nothing and does not look the asset up", async () => {
    mocks.isActive.mockResolvedValue(false);
    const result = await read();

    expect(result.content).toEqual([{ type: "text", text: ASSET_NOT_FOUND_MESSAGE }]);
    expect(result.isError).toBe(true);
    expect(mocks.find).not.toHaveBeenCalled();
    expect(mocks.getObject).not.toHaveBeenCalled();
  });

  it("refuses a bad reference before any lookup", async () => {
    const result = await read("nonsense");

    expect(result.isError).toBe(true);
    expect(mocks.find).not.toHaveBeenCalled();
  });

  it("returns the scaled image and what it is", async () => {
    const result = await read(`asset:${ID}`, OWNER, 600);

    expect(result.isError).toBeUndefined();
    expect(result.content[0]).toMatchObject({ type: "image", mimeType: "image/jpeg" });
    expect(details(result)).toEqual({
      id: ID,
      name: "Holiday.jpg",
      kind: "image",
      mimeType: "image/jpeg",
      sizeBytes: 1000,
      altText: "A beach",
      description: "Private note about the trip",
      originalDimensions: { width: 3000, height: 2000 },
      returned: { width: 600, height: 400, mimeType: "image/jpeg" },
    });
    expect(mocks.getObject).toHaveBeenCalledWith(`users/${OWNER}/assets/${ID}.jpg`);
    // The storage key is internal.
    expect(JSON.stringify(details(result))).not.toContain("users/");
  });

  it("keeps a private asset's description from someone who is not its owner", async () => {
    expect(details(await read(ID, OTHER))).not.toHaveProperty("description");

    mocks.find.mockResolvedValue(asset({ visibility: "public" }));
    expect(details(await read(ID, OTHER))).toHaveProperty("description");
  });

  it("returns metadata only for what is not an image", async () => {
    for (const extra of [
      { kind: "pdf", mimeType: "application/pdf" },
      { kind: "video", mimeType: "video/mp4" },
      // An unrestricted upload is never decoded, whatever it says it is.
      { kind: "file", mimeType: "image/svg+xml" },
    ]) {
      mocks.find.mockResolvedValue(asset(extra));
      const result = await read();

      expect(result.isError).toBeUndefined();
      expect(hasImage(result)).toBe(false);
      expect(details(result).note).toContain("Only images");
    }
    expect(mocks.getObject).not.toHaveBeenCalled();
  });

  it("does not read an enormous original", async () => {
    mocks.find.mockResolvedValue(asset({ sizeBytes: MAX_SOURCE_IMAGE_BYTES + 1 }));
    const result = await read();

    expect(details(result).note).toContain("too large");
    expect(mocks.getObject).not.toHaveBeenCalled();
  });

  it("keeps storage errors to the server log", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.getObject.mockRejectedValue(new Error("AccessDenied on bucket secret-bucket"));
    const result = await read();

    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).not.toContain("secret-bucket");
    expect(error).toHaveBeenCalled();
  });

  it("says when the stored file is gone", async () => {
    mocks.getObject.mockRejectedValue(Object.assign(new Error("gone"), { name: "NoSuchKey" }));
    const result = await read();

    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).toContain("missing from storage");
  });

  it("falls back to metadata when the file cannot be decoded", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mocks.getObject.mockImplementation(async () => stored(Buffer.from("broken")));
    const result = await read();

    expect(hasImage(result)).toBe(false);
    expect(details(result).note).toContain("could not be decoded");
  });
});
