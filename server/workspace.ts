import "server-only";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import { auth } from "@/auth";
import {
  listPublicDocuments,
} from "@/server/documents";
import { purgeExpiredArchivedDocumentsForUser } from "@/server/documents-data";
import { requireCompletedProfile } from "@/server/profile";
import { listPublishedOfficialDocs } from "@/server/official-docs";
import { listServiceGroupsForUser } from "@/server/services";
import { getUserExtensionSetting, listUserSettings } from "@/server/user-settings";
import {
  loadWorkspaceTreeLists,
  publishedDocuments,
  readPinnedDocumentIds,
} from "@/server/workspace-tree";
import { buildPreferences } from "@/lib/settings/preferences";
import { toWorkspacePublicDocumentItem } from "@/server/public-documents-feed";
import {
  parseWorkspaceLayout,
  parseWorkspaceTabs,
  workspaceLayoutCookie,
  workspaceTabsCookie,
} from "@/lib/workspace-layout";
import type {
  WorkspaceGuideGroup,
  WorkspacePublicDocumentItem,
} from "@/components/workspace/workspace-types";

/**
 * The workspace shell's bootstrap: profile, layout cookies, settings, and
 * metadata-only document/folder listings (no bodies — the shell never reads
 * them). Memoized per request with React `cache`, so the workspace layout and
 * the page beneath it share one run instead of repeating every query, and the
 * Bin purge below happens once per request.
 */
export const getWorkspaceData = cache(loadWorkspaceData);

async function loadWorkspaceData() {
  const session = await auth();

  if (!session?.user?.id) {
    redirect("/login");
  }

  const profile = await requireCompletedProfile();
  const cookieStore = await cookies();
  const layout = parseWorkspaceLayout(
    cookieStore.get(workspaceLayoutCookie)?.value,
  );
  const tabs = parseWorkspaceTabs(cookieStore.get(workspaceTabsCookie)?.value);

  // Resolve the Bin retention preference and lazily purge expired archived
  // documents before listing anything, so purged docs never reach the client.
  const userSettings = await listUserSettings({ userId: session.user.id });
  const preferences = buildPreferences(userSettings);
  const binRetentionDays = preferences.filesAssets.binRetentionDays;
  await purgeExpiredArchivedDocumentsForUser(session.user.id, binRetentionDays);

  // The file tree's lists come from `server/workspace-tree.ts`, the same
  // mapping `GET /api/workspace/tree` and `/items` use, so the live tree cache
  // this seeds (docs/29_LIVE_UPDATES_PLAN.md §2.5) holds identical shapes.
  const [
    tree,
    publicDocumentRows,
    officialDocs,
    services,
    tasksSetting,
  ] = await Promise.all([
    loadWorkspaceTreeLists(session.user.id),
    listPublicDocuments({ userId: session.user.id, body: "none" }),
    listPublishedOfficialDocs(),
    listServiceGroupsForUser(session.user.id),
    getUserExtensionSetting({ userId: session.user.id, extensionId: "vault.tasks" }),
  ]);
  const { owned, shared, archived, folders, sharedFolders } = tree;
  const published = publishedDocuments(owned);

  const publicDocuments: WorkspacePublicDocumentItem[] = publicDocumentRows.map(
    toWorkspacePublicDocumentItem,
  );
  const guideGroups = officialDocs.reduce<WorkspaceGuideGroup[]>((groups, doc) => {
    const existing = groups.find((group) => group.category === doc.category);
    const item = {
      id: doc.id,
      slug: doc.slug,
      title: doc.title,
      category: doc.category,
      href: `/docs/guides/${doc.slug}`,
    };

    if (existing) {
      existing.docs.push(item);
      return groups;
    }

    return [...groups, { category: doc.category, docs: [item] }];
  }, []);

  return {
    profile,
    // Server-only: the layout reuses these instead of reading settings again.
    // `WorkspaceChrome` receives an explicit subset, never this whole object.
    preferences,
    layout,
    tabs,
    owned,
    shared,
    published,
    archived,
    binRetentionDays,
    confirmMoveToBin: preferences.filesAssets.confirmMoveToBin,
    pinnedDocumentIds: readPinnedDocumentIds(userSettings),
    folders,
    sharedFolders,
    services,
    publicDocuments,
    guideGroups,
    tasksEnabled: tasksSetting?.enabled ?? false,
  };
}
