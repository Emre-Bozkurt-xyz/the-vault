import { describe, expect, it } from "vitest";

import { ACCESS_REVOKED_PREFIX, accessRevokedMessage, parseAccessRevokedReason } from "@/lib/collab-access";
import { collabAccessPayloads, COLLAB_ACCESS_CHANNEL } from "@/server/collab-access-events";

import * as collabAccess from "../scripts/collab-access.mjs";

describe("collab access reasons", () => {
  it("recognises revocations and leaves other failures retryable", () => {
    expect(parseAccessRevokedReason("access-revoked:forbidden")).toBe("forbidden");
    expect(parseAccessRevokedReason("access-revoked:deleted")).toBe("deleted");
    expect(parseAccessRevokedReason("access-revoked:banned")).toBe("banned");
    expect(parseAccessRevokedReason("access-revoked")).toBe("forbidden");
    expect(parseAccessRevokedReason("unauthorized")).toBeNull();
    expect(parseAccessRevokedReason("permission-denied")).toBeNull();
    expect(parseAccessRevokedReason(undefined)).toBeNull();
  });

  it("words each kind", () => {
    expect(accessRevokedMessage("forbidden")).toMatch(/edit access .* removed/);
    expect(accessRevokedMessage("deleted")).toMatch(/deleted/);
    expect(accessRevokedMessage("banned")).toMatch(/account/);
  });

  it("agrees with the collab server on names", () => {
    expect(collabAccess.ACCESS_REVOKED).toBe(ACCESS_REVOKED_PREFIX);
    expect(collabAccess.ACCESS_CHANNEL).toBe(COLLAB_ACCESS_CHANNEL);
  });
});

describe("access notices", () => {
  it("are what the collab server parses", () => {
    const [user] = collabAccessPayloads({ userId: "u1" });
    expect(collabAccess.parseAccessNotice(user)).toEqual({ documentId: undefined, userId: "u1" });

    const docs = collabAccessPayloads({ documentIds: ["d1", "d2", "d1"] });
    expect(docs.map((payload: string) => collabAccess.parseAccessNotice(payload))).toEqual([
      { documentId: "d1", userId: undefined },
      { documentId: "d2", userId: undefined },
    ]);
    expect(collabAccess.parseAccessNotice("not json")).toBeNull();
    expect(collabAccess.parseAccessNotice("{}")).toBeNull();
  });

  it("select the connections they concern", () => {
    const connections = [
      { documentName: "d1", userId: "u1" },
      { documentName: "d1", userId: "u2" },
      { documentName: "d2", userId: "u1" },
    ];
    expect(collabAccess.connectionsForNotice(connections, { documentId: "d1" })).toHaveLength(2);
    expect(collabAccess.connectionsForNotice(connections, { userId: "u1" })).toEqual([connections[0], connections[2]]);
  });
});
