import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { listTagsForDocumentIds } from "@/server/documents";
import {
  getDocumentForUser,
  getDocumentVersionForUser,
  listArchivedDocumentsForUser,
  listDocumentVersionsForUser,
} from "@/server/documents-data";
import { listAssetsForUser } from "@/server/assets";
import { listDocumentSnippetsForOwner } from "@/server/snippets";
import { resolveMcpUserId } from "@/lib/mcp/user";
import {
  AGENT_IMAGE_DEFAULT_DIMENSION,
  AGENT_IMAGE_MAX_DIMENSION,
} from "@/lib/mcp/asset-image";
import { readAssetForAgent } from "@/lib/mcp/read-asset";
import { isFolderTemplateTitle } from "@/lib/folder-templates";
import { READS } from "@/lib/mcp/annotations";
import { DOCUMENT_NOT_FOUND } from "@/lib/mcp/document-ref";
import { documentIdInput, tagsFromList } from "@/lib/mcp/inputs";
import { sliceMarkdownByHeading } from "@/lib/mcp/markdown-slice";
import { MAX_READ_CHARS, READ_CHARS, windowMarkdown } from "@/lib/mcp/markdown-window";
import { buildDocumentLinks, type LinkedDocument } from "@/lib/mcp/document-links";
import {
  KNOWLEDGE_BASE_DEFAULTS,
  buildKnowledgeBaseContext,
  findKnowledgeBase,
  renderKnowledgeBaseContext,
} from "@/lib/mcp/knowledge-base";
import { failure, json, minute, runTool, text, withBody, withoutNulls } from "@/lib/mcp/tool-result";
import {
  describeDocumentLocation,
  loadWorkspaceSnapshot,
  resolveDocumentId,
  resolveFolderScope,
  type WorkspaceDocument,
} from "@/lib/mcp/workspace-context";
import {
  countLines,
  documentPreview,
  outlineWithLines,
  parseSearchQuery,
  parseSearchTerms,
  rankDocuments,
} from "@/lib/mcp/workspace-index";

const folderInput = z
  .string()
  .min(1)
  .optional()
  .describe("Limit to one folder, by path (e.g. 'Courses/CS101') or id.");

const recursiveInput = z
  .boolean()
  .default(true)
  .describe("With `folder`: include its subfolders.");

const scopeInput = z
  .enum(["owned", "shared", "all"])
  .default("all")
  .describe("owned: the user's own; shared: other people's that the user can open.");

const tagsInput = z
  .array(z.string())
  .optional()
  .describe("Require all of these tags (a folder's default tags count).");

/** Narrows a snapshot by scope and folder, the filters every listing shares. */
function filterDocuments(
  documents: WorkspaceDocument[],
  options: {
    scope: "owned" | "shared" | "all";
    folderIds?: Set<string>;
  },
): WorkspaceDocument[] {
  return documents.filter((document) => {
    if (options.scope === "owned" && document.source !== "owned") return false;
    if (options.scope === "shared" && document.source === "owned") return false;
    if (
      options.folderIds &&
      !(document.folderId && options.folderIds.has(document.folderId))
    ) {
      return false;
    }
    return true;
  });
}

/**
 * A document in a listing. The usual case is left out (the tools say so): the
 * user's own, private, untagged. The title is the end of the path.
 */
function documentSummary(document: WorkspaceDocument, tags: string[]) {
  return {
    id: document.id,
    path: document.path,
    ...(document.role !== "owner" ? { role: document.role } : {}),
    ...(document.ownerUsername ? { owner: document.ownerUsername } : {}),
    ...(document.visibility !== "private" ? { visibility: document.visibility } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    updated: minute(document.updatedAt),
  };
}

const LISTED_LINKS = 15;
const LINK_SUMMARY_CHARS = 140;

/**
 * Links and backlinks of one document, resolved only within what the user can
 * read. Links whose id is already in `shown` are left out: the agent has it.
 */
async function linksFor(
  userId: string,
  document: { id: string; title: string; markdown: string; updatedAt: Date },
  path: string,
  shown = "",
) {
  const snapshot = await loadWorkspaceSnapshot(userId);
  const links = buildDocumentLinks({ ...document, path }, snapshot.documents, {
    limit: LISTED_LINKS,
  });
  const view = ({ id, path: linkPath, summary }: LinkedDocument) => ({
    id,
    path: linkPath,
    ...(summary
      ? {
          summary:
            summary.length > LINK_SUMMARY_CHARS
              ? `${summary.slice(0, LINK_SUMMARY_CHARS)}…`
              : summary,
        }
      : {}),
  });
  const outbound = links.outbound.filter((link) => !shown.includes(link.id)).map(view);
  const backlinks = links.backlinks.map(view);
  if (outbound.length + backlinks.length + links.unresolved.length === 0) return {};

  return {
    links: {
      ...(outbound.length > 0 ? { outbound } : {}),
      ...(backlinks.length > 0 ? { backlinks } : {}),
      ...(links.unresolved.length > 0 ? { unresolved: links.unresolved } : {}),
      // Totals only where a list was cut short.
      ...(links.total.outbound > links.outbound.length ? { outboundTotal: links.total.outbound } : {}),
      ...(links.total.backlinks > backlinks.length ? { backlinkTotal: links.total.backlinks } : {}),
    },
  };
}

type Heading = { level: number; text: string; line: number };

/** Headings as `line text`, e.g. `42 ## Due dates`. */
const headingLine = (heading: Heading) =>
  `${heading.line} ${"#".repeat(heading.level)} ${heading.text}`;

function outlineLines(markdown: string): string[] {
  return outlineWithLines(markdown).map(headingLine);
}

const MAX_REMAINING_HEADINGS = 60;

/** The headings from `startLine` on, dropping deep levels when there are many. */
function remainingOutline(markdown: string, startLine: number): string[] {
  const rest = outlineWithLines(markdown).filter((heading) => heading.line >= startLine);
  const upTo = (depth: number) => rest.filter((heading) => heading.level <= depth);
  const depth = [6, 3].find((level) => upTo(level).length <= MAX_REMAINING_HEADINGS) ?? 2;
  return upTo(depth).slice(0, MAX_REMAINING_HEADINGS).map(headingLine);
}

/** What every read of one document says about it. Usual values are left out. */
function documentFacts(
  document: { id: string; markdown: string; updatedAt: Date; access: { canEdit: boolean } },
  path: string,
  tags: string[],
) {
  return {
    id: document.id,
    path,
    ...(tags.length > 0 ? { tags } : {}),
    ...(document.access.canEdit ? {} : { canEdit: false }),
    updated: document.updatedAt,
    lines: countLines(document.markdown),
  };
}

const lineInput = z.number().int().min(1).max(10_000_000).optional();

const maxCharsInput = z
  .number()
  .int()
  .min(1)
  .max(MAX_READ_CHARS)
  .optional()
  .describe(`About how much text to return at once (default ${READ_CHARS}).`);

/**
 * Registers the read-only Vault document tools on an MCP server. Every tool
 * resolves the acting user via {@link resolveMcpUserId} and reads only through
 * permission-checked functions, so a tool can never surface a document or
 * folder the user could not open in the app.
 */
export function registerVaultDocumentTools(server: McpServer): void {
  server.registerTool(
    "get_context",
    {
      title: "Get knowledge base context",
      description:
        "Call first when a task depends on knowing the user, their projects, decisions or preferences. Returns the notes of the user's `.kb` knowledge base that fit `task`, what else it holds, and its rules for writing to it.",
      annotations: READS,
      inputSchema: {
        task: z
          .string()
          .max(1000)
          .optional()
          .describe("What you are about to do or want to know, in a sentence. Omit for the index and rules only."),
        includeRules: z
          .boolean()
          .default(true)
          .describe("Include its rules. Pass false once you have read them in this conversation."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(KNOWLEDGE_BASE_DEFAULTS.maxLimit)
          .optional()
          .describe(`How many relevant notes (default ${KNOWLEDGE_BASE_DEFAULTS.limit}).`),
        maxChars: z
          .number()
          .int()
          .min(0)
          .max(KNOWLEDGE_BASE_DEFAULTS.maxMaxChars)
          .optional()
          .describe(
            `About how much note text to return (default ${KNOWLEDGE_BASE_DEFAULTS.maxChars}); what does not fit is listed.`,
          ),
      },
    },
    async ({ task, includeRules, limit, maxChars }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const snapshot = await loadWorkspaceSnapshot(userId);
        const found = task ? findKnowledgeBase(snapshot) : null;
        // Tags include folder-inherited ones, as in search_documents.
        const tags = found
          ? await listTagsForDocumentIds(found.documents.map((document) => document.id))
          : undefined;

        return text(
          renderKnowledgeBaseContext(
            buildKnowledgeBaseContext(snapshot, { task, includeRules, limit, maxChars, tags }),
          ),
        );
      }),
  );

  server.registerTool(
    "list_folders",
    {
      title: "List folders",
      description:
        "The folders the user can open, as paths like 'Courses/CS101/Week 3' with how many documents each holds. Start here when a request names a place ('the CS101 todo', 'my work notes'): titles repeat across folders. `template` marks a folder whose new documents follow a template. With includeDocuments, also the titles in each, i.e. the whole tree. A path works wherever a tool asks for a folder or document.",
      annotations: READS,
      inputSchema: {
        folder: folderInput.describe("Only this folder and what is under it, by path or id."),
        includeDocuments: z
          .boolean()
          .default(false)
          .describe("Also list each folder's document titles."),
      },
    },
    async ({ folder, includeDocuments }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const snapshot = await loadWorkspaceSnapshot(userId);
        const scope = folder
          ? resolveFolderScope(snapshot.folders, folder, true).folderIds
          : null;
        const byFolder = new Map<string, WorkspaceDocument[]>();
        const atRoot: WorkspaceDocument[] = [];

        for (const document of snapshot.documents) {
          // A document whose folder the user cannot see shows at the root,
          // matching how its path is reported everywhere else.
          if (document.folderId && document.folderPath !== null) {
            const list = byFolder.get(document.folderId) ?? [];
            list.push(document);
            byFolder.set(document.folderId, list);
          } else {
            atRoot.push(document);
          }
        }

        // A path is enough to name a folder or document, so an id appears only
        // where two of a kind share one.
        const repeated = (paths: string[]) => {
          const seen = new Set<string>();
          const twice = new Set<string>();
          for (const path of paths.map((value) => value.toLowerCase())) {
            if (seen.has(path)) twice.add(path);
            seen.add(path);
          }
          return (path: string) => twice.has(path.toLowerCase());
        };
        const folderRepeats = repeated(snapshot.folders.map((entry) => entry.path));
        const documentRepeats = repeated(snapshot.documents.map((document) => document.path));
        const holds = (documents: WorkspaceDocument[]) => {
          if (!includeDocuments) return { documents: documents.length };
          if (documents.length === 0) return {};
          return {
            titles: [...documents]
              .sort((a, b) => a.title.localeCompare(b.title))
              .map((document) =>
                documentRepeats(document.path)
                  ? { title: document.title, id: document.id }
                  : document.title,
              ),
          };
        };

        return json({
          folders: snapshot.folders
            .filter((entry) => !scope || scope.has(entry.id))
            .map((entry) => ({
              path: entry.path,
              ...(folderRepeats(entry.path) ? { id: entry.id } : {}),
              ...(entry.access !== "owner" ? { access: entry.access } : {}),
              ...(entry.ownerUsername ? { owner: entry.ownerUsername } : {}),
              ...holds(byFolder.get(entry.id) ?? []),
              // New documents here should follow it, so it is worth seeing
              // while choosing where one goes.
              ...((byFolder.get(entry.id) ?? []).some((document) => isFolderTemplateTitle(document.title))
                ? { template: true }
                : {}),
            })),
          ...(scope ? {} : { root: holds(atRoot) }),
        });
      }),
  );

  server.registerTool(
    "list_documents",
    {
      title: "List documents",
      description:
        "List documents the user can open, newest first or by path, filtered by folder, owner or tags. Each has its id, path (folders, then the title) and last update; `role` is left out when the user owns it, `visibility` when it is private. To find by words, use search_documents.",
      annotations: READS,
      inputSchema: {
        folder: folderInput,
        recursive: recursiveInput,
        scope: scopeInput,
        tags: tagsInput,
        sort: z
          .enum(["updated", "path"])
          .default("updated")
          .describe("updated: last changed first; path: alphabetical."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe("How many to return (default 50)."),
        offset: z
          .number()
          .int()
          .min(0)
          .max(100_000)
          .optional()
          .describe("Skip this many, for the next page."),
      },
    },
    async ({ folder, recursive, scope, tags, sort, limit, offset }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const snapshot = await loadWorkspaceSnapshot(userId);
        const folderIds = folder
          ? resolveFolderScope(snapshot.folders, folder, recursive).folderIds
          : undefined;
        let documents = filterDocuments(snapshot.documents, { scope, folderIds });
        const tagMap = await listTagsForDocumentIds(
          documents.map((document) => document.id),
        );
        const requiredTags = tags ? tagsFromList(tags) : [];

        if (requiredTags.length > 0) {
          documents = documents.filter((document) => {
            const documentTags = new Set(tagMap.get(document.id) ?? []);
            return requiredTags.every((tag) => documentTags.has(tag));
          });
        }

        if (sort === "path") {
          documents = [...documents].sort((a, b) => a.path.localeCompare(b.path));
        }

        const start = offset ?? 0;
        const page = documents.slice(start, start + (limit ?? 50));

        return json({
          total: documents.length,
          ...(start + page.length < documents.length ? { nextOffset: start + page.length } : {}),
          documents: page.map((document) =>
            documentSummary(document, tagMap.get(document.id) ?? []),
          ),
        });
      }),
  );

  server.registerTool(
    "search_documents",
    {
      title: "Search documents",
      description:
        "Find documents by words, in titles, aliases, summaries, tags, folder names, headings and text. Words match from their start ('deploy' finds 'deployment'), ignoring case and accents; \"double quotes\" match a phrase. Best matches first; `missed` lists words a document lacks. `hits` are matching lines with their numbers, for read_document's startLine. Give a query, tags or a folder.",
      annotations: READS,
      inputSchema: {
        query: z
          .string()
          .optional()
          .describe("Words or \"phrases\" to look for."),
        tags: tagsInput,
        folder: folderInput,
        recursive: recursiveInput,
        scope: scopeInput,
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("How many to return (default 10)."),
      },
    },
    async ({ query, tags, folder, recursive, scope, limit }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const parsed = parseSearchQuery(query ?? "");
        const terms = parsed.terms;
        const requiredTags = tags ? tagsFromList(tags) : [];

        if (terms.length === 0 && requiredTags.length === 0 && !folder) {
          return failure("Provide a query, tags, and/or a folder to search.");
        }

        const snapshot = await loadWorkspaceSnapshot(userId);
        const folderIds = folder
          ? resolveFolderScope(snapshot.folders, folder, recursive).folderIds
          : undefined;
        const candidates = filterDocuments(snapshot.documents, { scope, folderIds });
        const tagMap = await listTagsForDocumentIds(
          candidates.map((document) => document.id),
        );

        // Tags include folder-inherited ones, so they are both the filter and
        // the tag field the ranking scores.
        const searchable = candidates.flatMap((document) => {
          const documentTags = tagMap.get(document.id) ?? [];
          if (
            requiredTags.length > 0 &&
            !requiredTags.every((tag) => documentTags.includes(tag))
          ) {
            return [];
          }
          return [{ ...document, tags: documentTags }];
        });

        // Ranked: every term matched first, then partial matches, each by
        // score; ties keep the snapshot's newest-first order.
        const ranked = rankDocuments(searchable, terms);

        const matches = ranked.slice(0, limit ?? 10).map((match) => ({
          ...documentSummary(match.document, match.document.tags),
          ...(match.missedTerms.length > 0 ? { missed: match.missedTerms } : {}),
          ...(match.hits.length > 0
            ? { hits: match.hits.map((hit) => `${hit.line}: ${hit.text}`) }
            : { preview: documentPreview(match.document.markdown) }),
        }));

        return json({
          total: ranked.length,
          ...(terms.length > 1
            ? { matchingEveryWord: ranked.filter((match) => match.complete).length }
            : {}),
          matches,
        });
      }),
  );

  server.registerTool(
    "get_outline",
    {
      title: "Get document outline",
      description:
        "A document's headings with their line numbers, its length, tags, and what it links to and is linked from, without its text. For finding the part of a long document to read.",
      annotations: READS,
      inputSchema: {
        documentId: documentIdInput,
        includeLinks: z.boolean().default(true).describe("Include `links`."),
      },
    },
    async ({ documentId, includeLinks }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const document = await getDocumentForUser(
          userId,
          await resolveDocumentId(userId, documentId),
        );

        if (!document) {
          return failure(DOCUMENT_NOT_FOUND);
        }

        const [location, tagMap] = await Promise.all([
          describeDocumentLocation(userId, document),
          listTagsForDocumentIds([document.id]),
        ]);

        return json({
          ...documentFacts(document, location.path, tagMap.get(document.id) ?? []),
          characters: document.markdown.length,
          headings: outlineLines(document.markdown),
          ...(includeLinks ? await linksFor(userId, document, location.path) : {}),
        });
      }),
  );

  server.registerTool(
    "read_document",
    {
      title: "Read a document",
      description:
        "Read a document: facts about it, then its Markdown. A long one comes in parts, with `rest` saying where to continue and the headings still to come. When you know which part you need, ask for that `heading` or those lines. Also gives `links` (from other documents, and to any whose id is not in the text) and, on the user's own documents, the CSS `snippets` styling it.",
      annotations: READS,
      inputSchema: {
        documentId: documentIdInput,
        heading: z.string().optional().describe("Only the section under this heading."),
        startLine: lineInput.describe("First line, from 1."),
        endLine: lineInput.describe("Last line, inclusive."),
        maxChars: maxCharsInput,
        includeLinks: z
          .boolean()
          .optional()
          .describe("Include `links` (default: only when reading from the top)."),
      },
    },
    async ({ documentId, startLine, endLine, heading, maxChars, includeLinks }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const document = await getDocumentForUser(
          userId,
          await resolveDocumentId(userId, documentId),
        );

        if (!document) {
          return failure(DOCUMENT_NOT_FOUND);
        }

        const lineCount = countLines(document.markdown);
        let range: { startLine?: number; endLine?: number } = { startLine, endLine };

        if (heading) {
          const section = sliceMarkdownByHeading(document.markdown, heading);

          if (section === null) {
            const headings = outlineLines(document.markdown).slice(0, 40).join("; ");
            return failure(
              `No heading matching "${heading}" was found. ${headings ? `Its headings: ${headings}.` : "It has no headings."}`,
            );
          }

          range = { startLine: section.startLine, endLine: section.endLine };
        } else if (startLine !== undefined && startLine > lineCount) {
          return failure(`The document has ${lineCount} lines.`);
        } else if (endLine !== undefined && endLine < (startLine ?? 1)) {
          return failure("endLine must be greater than or equal to startLine.");
        }

        const part = windowMarkdown(document.markdown, { ...range, maxChars });
        const isWhole = part.startLine === 1 && part.endLine >= lineCount;
        const withLinks = includeLinks ?? (part.startLine === 1 && !heading);
        const [location, tagMap, snippets] = await Promise.all([
          describeDocumentLocation(userId, document),
          listTagsForDocumentIds([document.id]),
          // Only the owner sees which snippets style a document, as in the app.
          document.access.role === "owner"
            ? listDocumentSnippetsForOwner(userId, document.id)
            : null,
        ]);

        return withBody(
          {
            ...documentFacts(document, location.path, tagMap.get(document.id) ?? []),
            ...(isWhole ? {} : { shown: { startLine: part.startLine, endLine: part.endLine } }),
            ...(part.rest
              ? {
                  rest: {
                    ...part.rest,
                    ...(heading
                      ? {}
                      : { headings: remainingOutline(document.markdown, part.rest.startLine) }),
                  },
                }
              : {}),
            ...(snippets && snippets.length > 0
              ? {
                  snippets: snippets.map((row) => ({
                    name: row.name,
                    ...(row.status === "ok" ? {} : { status: row.status }),
                  })),
                }
              : {}),
            // Resolved over the whole document, whatever part is shown.
            ...(withLinks ? await linksFor(userId, document, location.path, part.markdown) : {}),
          },
          part.markdown,
        );
      }),
  );

  server.registerTool(
    "list_deleted_documents",
    {
      title: "List deleted documents",
      description:
        "The user's deleted documents, still in the Bin, newest first, with ids for restore_document.",
      annotations: READS,
      inputSchema: {},
    },
    async (_args, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const deleted = await listArchivedDocumentsForUser(userId);

        return json({ documents: withoutNulls(deleted) });
      }),
  );

  server.registerTool(
    "list_versions",
    {
      title: "List document versions",
      description:
        "A document's recent saved versions: id, when, why, by whom, length and opening. For read_version and restore_version. Needs edit access.",
      annotations: READS,
      inputSchema: {
        documentId: documentIdInput,
      },
    },
    async ({ documentId }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const id = await resolveDocumentId(userId, documentId);
        const versions = await listDocumentVersionsForUser(id, userId);

        return json({
          versions: versions.map((version) => ({
            id: version.id,
            saved: minute(version.createdAt),
            reason: version.reason,
            // A name is enough; a collaborator's email is not an agent's business.
            ...(version.createdByName ? { by: version.createdByName } : {}),
            title: version.title,
            characters: version.markdownLength,
            opening: version.markdownPreview.replace(/\s+/g, " ").slice(0, 100),
          })),
        });
      }),
  );

  server.registerTool(
    "read_version",
    {
      title: "Read a document version",
      description:
        "Read one saved version of a document, to compare with the current text before restoring. A long one comes in parts, like read_document.",
      annotations: READS,
      inputSchema: {
        documentId: documentIdInput,
        versionId: z.string().min(1).max(100).describe("From list_versions."),
        startLine: lineInput.describe("First line, from 1."),
        maxChars: maxCharsInput,
      },
    },
    async ({ documentId, versionId, startLine, maxChars }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const version = await getDocumentVersionForUser(
          userId,
          await resolveDocumentId(userId, documentId),
          versionId,
        );

        if (!version) {
          return failure("Version not found or you do not have access.");
        }

        const { markdown, ...details } = version;
        const part = windowMarkdown(markdown, { startLine, maxChars });

        return withBody(withoutNulls({ ...details, rest: part.rest }), part.markdown);
      }),
  );

  server.registerTool(
    "search_assets",
    {
      title: "Search assets",
      description:
        "Find the user's uploaded files (images, PDFs, video, others) by words in their name, description or alt text, by tag and by kind. The id is for read_asset (to look) and embed_asset (to place).",
      annotations: READS,
      inputSchema: {
        query: z
          .string()
          .optional()
          .describe("Words to look for."),
        tags: z
          .array(z.string())
          .optional()
          .describe("Require all of these tags."),
        kind: z
          .enum(["image", "pdf", "video", "file"])
          .optional()
          .describe('"file" is any other type.'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("How many to return (default 20)."),
      },
    },
    async ({ query, tags, kind, limit }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const assets = await listAssetsForUser(userId);
        const terms = parseSearchTerms(query ?? "");
        const requiredTags = tags ? tagsFromList(tags) : [];

        const matches = assets
          .filter((asset) => {
            if (kind && asset.kind !== kind) {
              return false;
            }

            if (terms.length > 0) {
              const haystack =
                `${asset.displayName} ${asset.description ?? ""} ${asset.altText ?? ""}`.toLowerCase();
              if (!terms.every((term) => haystack.includes(term))) {
                return false;
              }
            }

            if (requiredTags.length > 0) {
              const assetTags = new Set(asset.tags);
              if (!requiredTags.every((tag) => assetTags.has(tag))) {
                return false;
              }
            }

            return true;
          })
          .slice(0, limit ?? 20)
          .map((asset) => ({
            id: asset.id,
            name: asset.displayName,
            kind: asset.kind,
            ...(asset.description ? { description: asset.description } : {}),
            ...(asset.altText ? { altText: asset.altText } : {}),
            ...(asset.tags.length > 0 ? { tags: asset.tags } : {}),
            sizeBytes: asset.sizeBytes,
          }));

        return json({ assets: matches });
      }),
  );

  server.registerTool(
    "read_asset",
    {
      title: "View an asset",
      description:
        "Look at an image the user can open, scaled down, with its name, alt text and description. Other files return only the facts.",
      annotations: READS,
      inputSchema: {
        assetId: z
          .string()
          .min(1)
          .max(500)
          .describe("An id from search_assets, or an embed as written in a document (`![[asset:<id>|…]]`)."),
        maxDimension: z
          .number()
          .int()
          .positive()
          .optional()
          .describe(
            `Longest side in pixels (default ${AGENT_IMAGE_DEFAULT_DIMENSION}, at most ${AGENT_IMAGE_MAX_DIMENSION}). Smaller costs less context.`,
          ),
      },
    },
    async ({ assetId, maxDimension }, extra) =>
      runTool(async () =>
        readAssetForAgent({
          userId: resolveMcpUserId(extra),
          reference: assetId,
          maxDimension,
        }),
      ),
  );
}
