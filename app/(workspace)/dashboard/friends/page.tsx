import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { UserPlus } from "lucide-react";

import { auth } from "@/auth";
import { LiveRouteRefresh } from "@/components/live/LiveRouteRefresh";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { UserSearchField } from "@/components/user-search-field";
import {
  WorkspacePage,
  WorkspacePageHeader,
} from "@/components/workspace/WorkspacePage";
import { WorkspacePageRegistration } from "@/components/workspace/WorkspaceChrome";
import {
  acceptFriendRequestAction,
  rejectFriendRequestAction,
  removeFriendAction,
  sendFriendRequestAction,
} from "@/server/friends";
import {
  listFriendPageData,
} from "@/server/friends-data";
import { requireCompletedProfile } from "@/server/profile";

export default async function FriendsPage() {
  const session = await auth();

  if (!session?.user?.id) {
    redirect("/login");
  }

  await requireCompletedProfile();
  const { friends, incomingRequests, outgoingRequests } =
    await listFriendPageData(session.user.id);

  return (
    <>
      <WorkspacePageRegistration
        page={{ type: "settings", title: "Friends", href: "/dashboard/friends" }}
      />
      <LiveRouteRefresh topics={["friends"]} />
      <WorkspacePage width="narrow" className="grid gap-8">
        <WorkspacePageHeader
          title="Friends"
          description="People you can share documents and folders with."
        />

        <section aria-labelledby="friends-add">
          <h2 id="friends-add" className="mb-2 font-medium">
            Add a friend
          </h2>
          <form
            action={sendFriendRequestAction}
            className="flex flex-col gap-2 sm:flex-row sm:items-start"
          >
            <div className="min-w-0 flex-1">
              <UserSearchField />
            </div>
            <Button type="submit">
              <UserPlus data-icon="inline-start" />
              Send request
            </Button>
          </form>
        </section>

        {incomingRequests.length > 0 ? (
          <FriendSection id="friends-incoming" title="Requests" count={incomingRequests.length}>
            {incomingRequests.map((request) => (
              <FriendRow
                key={request.id}
                user={{
                  name: request.requesterName,
                  username: request.requesterUsername,
                  email: request.requesterEmail,
                  image: request.requesterImage,
                }}
              >
                <form action={acceptFriendRequestAction}>
                  <input type="hidden" name="requestId" value={request.id} />
                  <Button type="submit" size="sm">
                    Accept
                  </Button>
                </form>
                <form action={rejectFriendRequestAction}>
                  <input type="hidden" name="requestId" value={request.id} />
                  <Button type="submit" variant="ghost" size="sm">
                    Decline
                  </Button>
                </form>
              </FriendRow>
            ))}
          </FriendSection>
        ) : null}

        <FriendSection id="friends-list" title="Friends" count={friends.length}>
          {friends.length === 0 ? (
            <p className="py-2 text-sm text-muted-foreground">
              No friends yet. Send a request to someone you want to write with.
            </p>
          ) : (
            friends.map((friend) => (
              <FriendRow
                key={friend.id}
                user={{
                  name: friend.name,
                  username: friend.username,
                  email: friend.email,
                  image: friend.image,
                }}
              >
                <form action={removeFriendAction}>
                  <input type="hidden" name="friendId" value={friend.id} />
                  <Button type="submit" variant="ghost" size="sm">
                    Remove
                  </Button>
                </form>
              </FriendRow>
            ))
          )}
        </FriendSection>

        {outgoingRequests.length > 0 ? (
          <FriendSection id="friends-sent" title="Sent" count={outgoingRequests.length}>
            {outgoingRequests.map((request) => (
              <FriendRow
                key={request.id}
                user={{
                  name: request.recipientName,
                  username: request.recipientUsername,
                  email: request.recipientEmail,
                  image: request.recipientImage,
                }}
              >
                <span className="text-[0.8125rem] text-muted-foreground">
                  Waiting
                </span>
              </FriendRow>
            ))}
          </FriendSection>
        ) : null}
      </WorkspacePage>
    </>
  );
}

function FriendSection({
  id,
  title,
  count,
  children,
}: {
  id: string;
  title: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="border-t border-border/60 pt-5">
      <h2 id={id} className="mb-1 flex items-baseline gap-2 font-medium">
        {title}
        <span className="text-[0.8125rem] font-normal text-muted-foreground">
          {count}
        </span>
      </h2>
      <div className="divide-y divide-border/50">{children}</div>
    </section>
  );
}

function FriendRow({
  user,
  children,
}: {
  user: {
    name: string | null;
    username?: string | null;
    email: string | null;
    image: string | null;
  };
  children: ReactNode;
}) {
  const { name, username, email, image } = user;
  const label = name ?? username ?? email ?? "Unnamed user";
  const fallback = label.slice(0, 1).toUpperCase();

  return (
    <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2">
      <div className="flex min-w-0 items-center gap-3">
        <Avatar>
          <AvatarImage src={image ?? undefined} alt="" />
          <AvatarFallback className="bg-sidebar-accent">{fallback}</AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{label}</p>
          <p className="truncate text-[0.8125rem] text-muted-foreground">
            {username ? `@${username}` : email}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-1">{children}</div>
    </div>
  );
}
