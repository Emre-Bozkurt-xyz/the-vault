import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { FolderPlus } from "lucide-react";

import { auth } from "@/auth";
import { Button } from "@/components/ui/button";
import { getFolderAccess } from "@/server/asset-folder-access";
import { joinFolder, resolveJoinToken } from "@/server/asset-folder-sharing";
import { AssetError, requireAssetUser } from "@/server/assets";

type JoinPageProps = { params: Promise<{ token: string }> };

// Always rendered per request: a link can be turned off at any moment.
export const dynamic = "force-dynamic";

// Says nothing about the folder: link previews are fetched by strangers.
export const metadata: Metadata = {
  title: "Invitation · Vault",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/**
 * `/join/<token>`: an invitation to a shared media folder (docs/39). Needs a
 * Vault account. Opening it changes nothing; the button joins.
 */
export default async function JoinFolderPage({ params }: JoinPageProps) {
  const { token } = await params;
  const session = await auth();
  if (!session?.user?.id) {
    redirect(`/login?callbackUrl=${encodeURIComponent(`/join/${token}`)}`);
  }

  const offer = await resolveJoinToken(token);
  if (!offer) notFound();

  const access = await getFolderAccess(session.user.id, offer.folderId);
  if (access && (access.role !== "viewer" || offer.role === "viewer")) {
    redirect(`/assets?folder=${offer.folderId}`);
  }

  async function join() {
    "use server";
    const user = await requireAssetUser();
    let folderId: string;
    try {
      folderId = await joinFolder(user.id, token);
    } catch (error) {
      if (error instanceof AssetError && error.status === 404) notFound();
      throw error;
    }
    redirect(`/assets?folder=${folderId}`);
  }

  return (
    <main className="grid min-h-screen place-items-center bg-background px-6 text-foreground">
      <section className="w-full max-w-md rounded-lg border border-border bg-card p-8 text-card-foreground">
        <p className="text-sm text-muted-foreground">{offer.ownerName} invited you to a shared folder</p>
        <h1 className="vault-display mt-2 break-words text-4xl font-normal leading-tight">{offer.folderName}</h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          {offer.role === "editor"
            ? "You can see everything in it, add your own photos and files, and help organize them. What you add belongs to the folder and stays if you leave. Others can download the originals, including any location saved in them."
            : "You can see and download everything in it."}
        </p>
        <form action={join} className="mt-6">
          <Button type="submit">
            <FolderPlus data-icon="inline-start" />
            Join folder
          </Button>
        </form>
      </section>
    </main>
  );
}
