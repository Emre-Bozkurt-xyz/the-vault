import { SnippetsSettingsSection } from "@/components/settings/SnippetsSettingsSection";
import { WorkspacePageRegistration } from "@/components/workspace/WorkspaceChrome";
import { WorkspacePage } from "@/components/workspace/WorkspacePage";
import { requireActiveUser } from "@/server/authz";
import {
  getSnippetForUser,
  getViewerStylingPreference,
  listSnippetsForUser,
} from "@/server/snippets";

type SnippetsPageProps = {
  searchParams: Promise<{ snippet?: string | string[] }>;
};

const pageDescriptor = { type: "snippets", title: "Snippets", href: "/snippets" } as const;

/**
 * The Snippets workspace tab (docs/17_POLISH_AND_CSS_SNIPPETS_PLAN.md §8.2):
 * the same manager and editor as Settings → Snippets, with room to work.
 * `?snippet=<id>` opens one of the viewer's own snippets; anything else
 * (someone else's id, a malformed one) just lands on the list.
 */
export default async function SnippetsPage({ searchParams }: SnippetsPageProps) {
  // Signed out -> /login, banned -> /banned.
  const user = await requireActiveUser();

  const { snippet } = await searchParams;
  const requestedId = typeof snippet === "string" ? snippet : null;

  const [snippets, applyAuthorStyling, initialEditing] = await Promise.all([
    listSnippetsForUser(user.id),
    getViewerStylingPreference(user.id),
    requestedId ? getSnippetForUser(user.id, requestedId) : Promise.resolve(null),
  ]);

  return (
    <>
      <WorkspacePageRegistration page={pageDescriptor} />
      <WorkspacePage width="wide">
        <header className="mb-6 grid gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Snippets</h1>
          <p className="text-sm text-muted-foreground">
            CSS that styles your documents for everyone who views them. Attach a
            snippet from a document&apos;s Styling card or with{" "}
            <span className="font-medium text-foreground">Attach snippet…</span> in
            the command palette.
          </p>
        </header>
        <SnippetsSettingsSection
          layout="page"
          initialSnippets={snippets}
          initialApplyAuthorStyling={applyAuthorStyling}
          initialEditing={initialEditing}
        />
      </WorkspacePage>
    </>
  );
}
