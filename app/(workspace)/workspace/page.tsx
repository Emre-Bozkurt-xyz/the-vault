import { WorkspacePageRegistration } from "@/components/workspace/WorkspaceChrome";
import { WorkspaceNewTab } from "@/components/workspace/WorkspaceNewTab";
import { withoutHiddenDocuments } from "@/lib/folder-paths";
import { getWorkspaceData } from "@/server/workspace";

export default async function WorkspacePage() {
  const workspace = await getWorkspaceData();
  const userLabel =
    workspace.profile.nickname ??
    workspace.profile.username ??
    workspace.profile.email ??
    "New tab";
  // Hidden (dot) folders and dot documents stay out of Recent and the new tab
  // search.
  const documents = withoutHiddenDocuments(
    [...workspace.folders, ...workspace.sharedFolders],
    [...workspace.owned, ...workspace.shared],
  );

  return (
    <>
      <WorkspacePageRegistration
        page={{ type: "new", title: "New tab", href: "/workspace" }}
      />
      <WorkspaceNewTab
        recentDocuments={[...documents]
          .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
          .slice(0, 8)}
        searchableDocuments={documents}
        userLabel={userLabel}
        tasksEnabled={workspace.tasksEnabled}
      />
    </>
  );
}
