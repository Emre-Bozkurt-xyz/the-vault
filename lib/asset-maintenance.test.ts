import { describe, expect, it } from "vitest";

import { renditionKey, RENDITION_VERSION } from "./asset-renditions";
import { checkOrphanDeletion, selectOrphanKeys } from "./asset-maintenance";

const now = new Date("2026-10-14T12:00:00Z");
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 60 * 60 * 1000);

describe("selectOrphanKeys", () => {
  const graceMs = 6 * 60 * 60 * 1000;

  it("deletes old, unreferenced objects under the asset prefix", () => {
    expect(
      selectOrphanKeys({
        objects: [{ key: "users/u1/assets/a.png", lastModified: hoursAgo(48) }],
        referencedKeys: new Set(),
        liveRenditions: new Map(),
        now,
        graceMs,
      }),
    ).toEqual(["users/u1/assets/a.png"]);
  });

  it("keeps objects a live asset references", () => {
    expect(
      selectOrphanKeys({
        objects: [{ key: "users/u1/assets/a.png", lastModified: hoursAgo(48) }],
        referencedKeys: new Set(["users/u1/assets/a.png"]),
        liveRenditions: new Map(),
        now,
        graceMs,
      }),
    ).toEqual([]);
  });

  it("keeps objects inside the grace period, or with no timestamp", () => {
    expect(
      selectOrphanKeys({
        objects: [
          { key: "users/u1/assets/new.png", lastModified: hoursAgo(1) },
          { key: "users/u1/assets/unknown.png", lastModified: null },
        ],
        referencedKeys: new Set(),
        liveRenditions: new Map(),
        now,
        graceMs,
      }),
    ).toEqual([]);
  });

  it("never touches keys outside the asset prefix", () => {
    expect(
      selectOrphanKeys({
        objects: [
          { key: "backups/2026-10-01.tar.gz", lastModified: hoursAgo(500) },
          { key: "t/seeded.png", lastModified: hoursAgo(500) },
        ],
        referencedKeys: new Set(),
        liveRenditions: new Map(),
        now,
        graceMs,
      }),
    ).toEqual([]);
  });

  describe("renditions", () => {
    const owner = "11111111-1111-4111-8111-111111111111";
    const asset = "22222222-2222-4222-8222-222222222222";
    const other = "33333333-3333-4333-8333-333333333333";
    const key = (version: number, name: "thumb" | "display" = "thumb", ownerId = owner) =>
      renditionKey({ ownerId, assetId: asset, version, name });
    const old = (k: string) => ({ key: k, lastModified: hoursAgo(48) });
    const ready = new Map([
      [asset, { ownerId: owner, renditionStatus: "ready" as const, renditionVersion: RENDITION_VERSION }],
    ]);

    it("keeps the current renditions of a live asset", () => {
      expect(
        selectOrphanKeys({
          objects: [old(key(RENDITION_VERSION)), old(key(RENDITION_VERSION, "display"))],
          referencedKeys: new Set(),
          liveRenditions: ready,
          now,
          graceMs,
        }),
      ).toEqual([]);
    });

    it("deletes renditions of purged assets, superseded versions, and forged owners", () => {
      const stale = old(key(RENDITION_VERSION + 1));
      const forged = old(key(RENDITION_VERSION, "thumb", other));
      const purged = old(renditionKey({ ownerId: owner, assetId: other, version: 1, name: "thumb" }));
      expect(
        selectOrphanKeys({
          objects: [stale, forged, purged],
          referencedKeys: new Set(),
          liveRenditions: ready,
          now,
          graceMs,
        }),
      ).toEqual([stale.key, forged.key, purged.key]);
    });

    it("deletes renditions of an asset whose generation failed or never ran", () => {
      for (const renditionStatus of ["failed", "none"] as const) {
        expect(
          selectOrphanKeys({
            objects: [old(key(RENDITION_VERSION))],
            referencedKeys: new Set(),
            liveRenditions: new Map([
              [asset, { ownerId: owner, renditionStatus, renditionVersion: RENDITION_VERSION }],
            ]),
            now,
            graceMs,
          }),
        ).toHaveLength(1);
      }
    });

    it("leaves a rendition written moments ago alone even before its row says ready", () => {
      expect(
        selectOrphanKeys({
          objects: [{ key: key(RENDITION_VERSION), lastModified: hoursAgo(1) }],
          referencedKeys: new Set(),
          liveRenditions: new Map(),
          now,
          graceMs,
        }),
      ).toEqual([]);
    });
  });
});

describe("checkOrphanDeletion", () => {
  const ok = {
    bucketDeploymentId: "deploy-a",
    databaseDeploymentId: "deploy-a",
    scannedObjects: 1000,
    referencedObjects: 990,
    orphanCount: 10,
    expectedCount: 10,
  };

  it("allows a small, reviewed deletion from this deployment's own bucket", () => {
    expect(checkOrphanDeletion(ok)).toEqual({ ok: true });
  });

  it("refuses the 2026-12-02 incident: another database seeing every file as an orphan", () => {
    const incident = {
      bucketDeploymentId: null,
      databaseDeploymentId: "laptop",
      scannedObjects: 287,
      referencedObjects: 0,
      orphanCount: 287,
      expectedCount: 287,
    };
    expect(checkOrphanDeletion(incident).ok).toBe(false);
    // Even with a forged marker, it is everything and nothing is referenced.
    expect(checkOrphanDeletion({ ...incident, bucketDeploymentId: "laptop" }).ok).toBe(false);
  });

  it("refuses a bucket without a marker or with another deployment's", () => {
    expect(checkOrphanDeletion({ ...ok, bucketDeploymentId: null }).ok).toBe(false);
    expect(checkOrphanDeletion({ ...ok, bucketDeploymentId: "deploy-b" }).ok).toBe(false);
  });

  it("refuses when the count changed since it was reviewed", () => {
    expect(checkOrphanDeletion({ ...ok, expectedCount: 9 }).ok).toBe(false);
  });

  it("refuses more than a tenth of a large bucket, allows up to 20 in a small one", () => {
    expect(checkOrphanDeletion({ ...ok, orphanCount: 101, expectedCount: 101 }).ok).toBe(false);
    expect(checkOrphanDeletion({ ...ok, orphanCount: 100, expectedCount: 100 }).ok).toBe(true);
    const small = { ...ok, scannedObjects: 30, referencedObjects: 12 };
    expect(checkOrphanDeletion({ ...small, orphanCount: 18, expectedCount: 18 }).ok).toBe(true);
    expect(checkOrphanDeletion({ ...small, orphanCount: 21, expectedCount: 21 }).ok).toBe(false);
  });

  it("refuses when the database references nothing in the bucket", () => {
    expect(
      checkOrphanDeletion({ ...ok, scannedObjects: 15, referencedObjects: 0, orphanCount: 15, expectedCount: 15 }).ok,
    ).toBe(false);
  });

  it("is a no-op success when there is nothing to delete", () => {
    expect(checkOrphanDeletion({ ...ok, orphanCount: 0, expectedCount: 0 })).toEqual({ ok: true });
  });
});
