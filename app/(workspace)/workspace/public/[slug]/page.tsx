import { DocumentBoard } from "@/components/markdown/board/DocumentBoard";
import { isBoardDocument } from "@/lib/board/markdown-board";
import { DocumentPageArt } from "@/components/markdown/DocumentPageArt";
import { parseDocumentAppearance } from "@/lib/content-metadata";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink } from "lucide-react";

import { ContentInteractionControl } from "@/components/content-interaction-control";
import { ExtensionOverlaySurface } from "@/components/extensions/ExtensionOverlays";
import { DocumentReadingFrame } from "@/components/markdown/DocumentReadingFrame";
import { DocumentStyling } from "@/components/markdown/DocumentStyling";
import { MarkdownDocument } from "@/components/markdown/MarkdownDocument";
import { resolveDocumentExtensions } from "@/server/extension-runtime";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { buttonVariants } from "@/components/ui/button";
import { WorkspacePageRegistration } from "@/components/workspace/WorkspaceChrome";
import { cn } from "@/lib/utils";
import { listAssetResolutionsForDocument } from "@/server/assets";
import {
  getPublicDocumentBySlug,
  listPublicWikiLinkResolutions,
} from "@/server/documents";
import { recordContentView } from "@/server/content-interactions";
import { getCurrentContentViewerIdentity } from "@/server/content-viewer";
import { listOfficialDocWikiLinkResolutions } from "@/server/official-docs";
import {
  getActiveSnippetCssForDocument,
  getViewerStylingPreference,
} from "@/server/snippets";
import { getCspNonce } from "@/lib/security/nonce";
import { pruneWikiEmbedBodies } from "@/lib/wiki-links";

type WorkspacePublicDocumentPageProps = {
  params: Promise<{ slug: string }>;
};

export default async function WorkspacePublicDocumentPage({
  params,
}: WorkspacePublicDocumentPageProps) {
  const { slug } = await params;
  const viewer = await getCurrentContentViewerIdentity();
  const document = await getPublicDocumentBySlug(slug, {
    userId: viewer.userId,
  });

  if (!document) {
    notFound();
  }

  const pageArt = parseDocumentAppearance(document.markdown);

  const viewedStats = await recordContentView({
    target: { kind: "document", id: document.id },
    viewer,
  });
  const stats = viewedStats ?? document.stats;

  const [publicWikiLinks, guideWikiLinks, assetLinks, documentExtensions] =
    await Promise.all([
      listPublicWikiLinkResolutions({ workspaceHrefs: true }),
      listOfficialDocWikiLinkResolutions(),
      listAssetResolutionsForDocument(document.id, null, document.markdown),
      // As an anonymous reader, whoever is signed in: a published page reads the
      // same for everyone, so no viewer preference applies and only
      // public-visibility extension state is loaded.
      resolveDocumentExtensions({
        surface: "public",
        document: { id: document.id, markdown: document.markdown },
        canEdit: false,
        userId: null,
      }),
    ]);
  // Only bodies this document transcludes travel with the page.
  const wikiLinks = pruneWikiEmbedBodies(
    {
      ...publicWikiLinks,
      ...guideWikiLinks,
    },
    document.markdown,
  );
  const ownerName = document.ownerName ?? document.ownerUsername ?? "Vault user";
  const ownerHandle = document.ownerUsername ? `@${document.ownerUsername}` : null;
  const ownerInitial = ownerName.trim().charAt(0).toUpperCase() || "V";
  const workspaceHref = `/workspace/public/${slug}`;
  const publicHref = `/public/${slug}`;

  const [applyStyling, nonce] = await Promise.all([
    getViewerStylingPreference(viewer.userId ?? null),
    getCspNonce(),
  ]);

  const snippetCss = applyStyling
    ? await getActiveSnippetCssForDocument(document.id)
    : "";

  return (
    <>
      <WorkspacePageRegistration
        page={{
          type: "public",
          title: document.title,
          href: workspaceHref,
        }}
        rightPanel={
          <PublicDocumentContextPanel
            publicHref={publicHref}
            ownerName={ownerName}
            ownerHandle={ownerHandle}
            updatedAt={document.updatedAt}
            documentId={document.id}
            stats={stats}
          />
        }
      />
      <article className="vault-doc-enter mx-auto grid min-h-full w-full max-w-[56rem] content-start gap-7 px-4 py-8 md:px-8 md:py-12">
        <header className="grid gap-5">
          <DocumentPageArt documentId={document.id} icon={pageArt.icon} coverAssetId={pageArt.coverAssetId} />
          <p className="text-[0.68rem] font-semibold uppercase tracking-[0.24em] text-muted-foreground">
            Public note
          </p>
          <h1 className="text-4xl font-semibold tracking-tight vault-display sm:text-5xl">
            {document.title}
          </h1>
          <div className="flex items-center gap-3 text-sm">
            <Avatar size="lg" className="bg-background/70">
              {document.ownerImage ? (
                <AvatarImage src={document.ownerImage} alt="" />
              ) : null}
              <AvatarFallback>{ownerInitial}</AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <p className="truncate font-medium text-foreground">{ownerName}</p>
              <p className="text-muted-foreground">
                {ownerHandle ? `${ownerHandle} - ` : ""}
                Updated {document.updatedAt.toLocaleDateString()}
              </p>
            </div>
          </div>
          <ContentInteractionControl
            targetKind="document"
            targetId={document.id}
            initialStats={stats}
            canLike={Boolean(viewer.userId)}
          />
        </header>

        <div className="border-t border-border/55 pt-6">
          <DocumentReadingFrame markdown={document.markdown} inAppLinks>
            <ExtensionOverlaySurface
                extensions={documentExtensions}
                links={{ wikiLinks, assetLinks }}
                markdown={document.markdown}
              >
              <DocumentStyling
                documentId={document.id}
                snippetCss={snippetCss}
                nonce={nonce}
                authorLabel={ownerHandle ?? ownerName}
              >
              {isBoardDocument(document.markdown) ? (
                <DocumentBoard markdown={document.markdown} documentId={document.id} />
              ) : (
              <MarkdownDocument
                markdown={document.markdown}
                className="vault-public-markdown"
                wikiLinks={wikiLinks}
                assetLinks={assetLinks}
                contained={false}
                extensions={documentExtensions}
              />
              )}
              </DocumentStyling>
            </ExtensionOverlaySurface>
          </DocumentReadingFrame>
        </div>
      </article>
    </>
  );
}

function PublicDocumentContextPanel({
  publicHref,
  ownerName,
  ownerHandle,
  updatedAt,
  documentId,
  stats,
}: {
  publicHref: string;
  ownerName: string;
  ownerHandle: string | null;
  updatedAt: Date;
  documentId: string;
  stats: {
    likeCount: number;
    viewCount: number;
    viewerHasLiked: boolean;
    score: number;
    trendingScore: number;
  };
}) {
  return (
    <div className="flex h-full flex-col overflow-y-auto px-3 py-3 text-sm">
      <section className="border-b border-border/70 pb-3">
        <p className="text-[0.66rem] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
          Public stats
        </p>
        <ContentInteractionControl
          targetKind="document"
          targetId={documentId}
          initialStats={stats}
          readOnly
          className="mt-3"
        />
      </section>

      <section className="border-b border-border/70 py-3">
        <h2 className="font-medium">Publisher</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {ownerName}
          {ownerHandle ? ` (${ownerHandle})` : ""}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          Updated {updatedAt.toLocaleDateString()}
        </p>
      </section>

      <section className="py-3">
        <Link
          href={publicHref}
          className={cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-2")}
        >
          <ExternalLink className="size-3.5" />
          Open public page
        </Link>
      </section>
    </div>
  );
}
