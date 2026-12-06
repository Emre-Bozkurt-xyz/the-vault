"use server";

import { and, eq, or, sql } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";

import { db } from "@/db";
import { friendRequests, friendships, users } from "@/db/schema";
import { requireActiveUser } from "@/server/authz";
import { publishLiveEvent } from "@/server/live-events";

const friendTargetSchema = z.object({
  userId: z.string().uuid().optional(),
  query: z.string().trim().min(1).max(120).optional(),
});
const requestIdSchema = z.string().uuid();
const userIdSchema = z.string().uuid();

/**
 * Tells both sides of a friendship or request that it changed (the `friends`
 * live topic, docs/29_LIVE_UPDATES_PLAN.md §2.3): their friends page and
 * friend pickers refetch. Called after the write commits.
 */
function publishFriendsChanged(userA: string, userB: string) {
  return publishLiveEvent({ topic: "friends", users: [userA, userB] });
}

function normalizeFriendPair(userA: string, userB: string) {
  return userA < userB
    ? { userLowId: userA, userHighId: userB }
    : { userLowId: userB, userHighId: userA };
}

export async function sendFriendRequestAction(formData: FormData) {
  const user = await requireActiveUser();

  const input = friendTargetSchema.parse({
    userId: formData.get("userId") || undefined,
    query: formData.get("query") || undefined,
  });

  const [recipient] = input.userId
    ? await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, input.userId))
        .limit(1)
    : input.query
      ? await db
          .select({ id: users.id })
          .from(users)
          .where(
            or(
              eq(users.email, input.query.toLowerCase()),
              eq(users.username, input.query.toLowerCase().replace(/^@/, "")),
            ),
          )
          .limit(1)
      : [];

  if (!recipient || recipient.id === user.id) {
    redirect("/dashboard/friends");
  }

  const pair = normalizeFriendPair(user.id, recipient.id);
  const [existingFriendship] = await db
    .select({ id: friendships.id })
    .from(friendships)
    .where(
      and(
        eq(friendships.userLowId, pair.userLowId),
        eq(friendships.userHighId, pair.userHighId),
      ),
    )
    .limit(1);

  if (existingFriendship) {
    redirect("/dashboard/friends");
  }

  const [reversePending] = await db
    .select({ id: friendRequests.id })
    .from(friendRequests)
    .where(
      and(
        eq(friendRequests.requesterId, recipient.id),
        eq(friendRequests.recipientId, user.id),
        eq(friendRequests.status, "pending"),
      ),
    )
    .limit(1);

  if (reversePending) {
    redirect("/dashboard/friends");
  }

  await db
    .insert(friendRequests)
    .values({
      requesterId: user.id,
      recipientId: recipient.id,
      status: "pending",
    })
    .onConflictDoUpdate({
      target: [friendRequests.requesterId, friendRequests.recipientId],
      set: {
        status: "pending",
        updatedAt: sql`now()`,
      },
    });
  await publishFriendsChanged(user.id, recipient.id);

  redirect("/dashboard/friends");
}

export async function acceptFriendRequestAction(formData: FormData) {
  const user = await requireActiveUser();

  const requestId = requestIdSchema.parse(formData.get("requestId"));

  const [request] = await db
    .select({
      requesterId: friendRequests.requesterId,
      recipientId: friendRequests.recipientId,
      status: friendRequests.status,
    })
    .from(friendRequests)
    .where(eq(friendRequests.id, requestId))
    .limit(1);

  if (
    !request ||
    request.recipientId !== user.id ||
    request.status !== "pending"
  ) {
    notFound();
  }

  const pair = normalizeFriendPair(request.requesterId, request.recipientId);

  await db.transaction(async (tx) => {
    await tx
      .update(friendRequests)
      .set({
        status: "accepted",
        updatedAt: sql`now()`,
      })
      .where(eq(friendRequests.id, requestId));

    await tx
      .insert(friendships)
      .values(pair)
      .onConflictDoNothing({
        target: [friendships.userLowId, friendships.userHighId],
      });
  });
  await publishFriendsChanged(request.requesterId, request.recipientId);

  redirect("/dashboard/friends");
}

export async function rejectFriendRequestAction(formData: FormData) {
  const user = await requireActiveUser();

  const requestId = requestIdSchema.parse(formData.get("requestId"));

  const [request] = await db
    .select({
      requesterId: friendRequests.requesterId,
      recipientId: friendRequests.recipientId,
      status: friendRequests.status,
    })
    .from(friendRequests)
    .where(eq(friendRequests.id, requestId))
    .limit(1);

  if (
    !request ||
    request.recipientId !== user.id ||
    request.status !== "pending"
  ) {
    notFound();
  }

  await db
    .update(friendRequests)
    .set({
      status: "rejected",
      updatedAt: sql`now()`,
    })
    .where(eq(friendRequests.id, requestId));
  await publishFriendsChanged(request.requesterId, request.recipientId);

  redirect("/dashboard/friends");
}

export async function removeFriendAction(formData: FormData) {
  const user = await requireActiveUser();

  const friendId = userIdSchema.parse(formData.get("friendId"));
  const pair = normalizeFriendPair(user.id, friendId);

  const removed = await db
    .delete(friendships)
    .where(
      and(
        eq(friendships.userLowId, pair.userLowId),
        eq(friendships.userHighId, pair.userHighId),
      ),
    )
    .returning({ id: friendships.id });
  // Only a real removal notifies: an arbitrary id must not let anyone poke
  // another user's open tabs.
  if (removed.length > 0) {
    await publishFriendsChanged(user.id, friendId);
  }

  redirect("/dashboard/friends");
}

