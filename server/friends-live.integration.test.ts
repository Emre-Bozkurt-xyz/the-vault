import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Friend writes announce themselves on the live bus
 * (docs/29_LIVE_UPDATES_PLAN.md §2.3): every send, accept, reject and remove
 * reaches both sides' subscribers through a real LISTEN, and nobody else.
 * Throwaway users, cascaded away afterwards.
 *
 *   TEST_DATABASE_URL=postgres://vault:vault@localhost:5432/vault npx vitest run server/friends-live
 */

const databaseUrl = process.env.TEST_DATABASE_URL;

// The acting user, as `requireActiveUser` would return it from the session.
const acting = vi.hoisted(() => ({ id: "" }));
vi.mock("@/server/authz", () => ({ requireActiveUser: async () => ({ id: acting.id }) }));

// Actions end in `redirect` / `notFound`, which throw in Next; same here.
class NavigationSignal extends Error {}
vi.mock("next/navigation", () => ({
  redirect: (href: string) => {
    throw new NavigationSignal(`redirect ${href}`);
  },
  notFound: () => {
    throw new NavigationSignal("not found");
  },
}));

describe.skipIf(!databaseUrl)("friends live events (database)", () => {
  type Db = typeof import("@/db");
  let db: Db["db"];
  let client: Db["client"];
  let schema: typeof import("@/db/schema");
  let orm: typeof import("drizzle-orm");
  let events: typeof import("@/server/live-events");
  let friends: typeof import("@/server/friends");

  const alice = randomUUID();
  const bob = randomUUID();
  const stranger = randomUUID();
  const userIds = [alice, bob, stranger];

  const received = new Map<string, unknown[]>();
  let offs: Array<() => void> = [];

  function form(fields: Record<string, string>) {
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) data.set(key, value);
    return data;
  }

  async function act(userId: string, action: () => Promise<unknown>) {
    acting.id = userId;
    await expect(action()).rejects.toBeInstanceOf(NavigationSignal);
  }

  /** Waits for one notice per side, then checks nobody else heard anything. */
  async function expectNoticeForBothSidesOnly() {
    await expect.poll(() => received.get(alice)?.length ?? 0, { timeout: 5000 }).toBe(1);
    await expect.poll(() => received.get(bob)?.length ?? 0, { timeout: 5000 }).toBe(1);
    expect(received.get(alice)).toEqual([{ topic: "friends", ids: null }]);
    expect(received.get(bob)).toEqual([{ topic: "friends", ids: null }]);
    // A control notice to the stranger proves anything sent earlier has arrived.
    await events.publishLiveEvent({ topic: "settings", users: [stranger] });
    await expect.poll(() => received.get(stranger)?.length ?? 0, { timeout: 5000 }).toBe(1);
    expect(received.get(stranger)).toEqual([{ topic: "settings", ids: null }]);
    received.clear();
  }

  async function pendingRequestId() {
    const [request] = await db
      .select({ id: schema.friendRequests.id })
      .from(schema.friendRequests)
      .where(
        orm.and(
          orm.eq(schema.friendRequests.requesterId, alice),
          orm.eq(schema.friendRequests.recipientId, bob),
          orm.eq(schema.friendRequests.status, "pending"),
        ),
      )
      .limit(1);
    return request.id;
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = databaseUrl;
    ({ db, client } = await import("@/db"));
    schema = await import("@/db/schema");
    orm = await import("drizzle-orm");
    events = await import("@/server/live-events");
    friends = await import("@/server/friends");

    await db.insert(schema.users).values(userIds.map((id, n) => ({ id, name: `Friends live user ${n}` })));

    offs = userIds.map((userId) =>
      events.subscribeToLiveEvents(userId, (notice) => {
        received.set(userId, [...(received.get(userId) ?? []), notice]);
      }),
    );
    // Wait until the LISTEN is in place before publishing.
    await (globalThis as { __vaultLiveEvents?: { listening: Promise<unknown> } }).__vaultLiveEvents?.listening;
  });

  afterAll(async () => {
    for (const off of offs) off();
    if (!db) return;
    // Requests and friendships cascade with their users.
    await db.delete(schema.users).where(orm.inArray(schema.users.id, userIds));
    await client.end();
  });

  it("sending a request notifies both sides", async () => {
    await act(alice, () => friends.sendFriendRequestAction(form({ userId: bob })));
    await expectNoticeForBothSidesOnly();
  });

  it("rejecting a request notifies both sides", async () => {
    await act(bob, async () => friends.rejectFriendRequestAction(form({ requestId: await pendingRequestId() })));
    await expectNoticeForBothSidesOnly();
  });

  it("accepting a request notifies both sides", async () => {
    await act(alice, () => friends.sendFriendRequestAction(form({ userId: bob })));
    await expectNoticeForBothSidesOnly();
    await act(bob, async () => friends.acceptFriendRequestAction(form({ requestId: await pendingRequestId() })));
    await expectNoticeForBothSidesOnly();
  });

  it("removing a friend notifies both sides; removing a non-friend notifies nobody", async () => {
    await act(bob, () => friends.removeFriendAction(form({ friendId: alice })));
    await expectNoticeForBothSidesOnly();

    await act(alice, () => friends.removeFriendAction(form({ friendId: stranger })));
    await events.publishLiveEvent({ topic: "settings", users: [stranger] });
    await expect.poll(() => received.get(stranger)?.length ?? 0, { timeout: 5000 }).toBe(1);
    expect(received.get(alice)).toBeUndefined();
    expect(received.get(bob)).toBeUndefined();
    expect(received.get(stranger)).toEqual([{ topic: "settings", ids: null }]);
  });
});
