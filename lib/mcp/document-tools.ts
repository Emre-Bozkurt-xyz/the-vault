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
import { normalizeTagList } from "@/lib/content-metadata";
import { resolveMcpUserId } from "@/lib/mcp/user";
import {
  AGENT_IMAGE_DEFAULT_DIMENSION,
  AGENT_IMAGE_MAX_DIMENSION,
} from "@/lib/mcp/asset-image";
import { readAssetForAgent } from "@/lib/mcp/read-asset";
import {
  sliceMarkdownByHeading,
  sliceMarkdownByLineRange,
} from "@/lib/mcp/markdown-slice";
import { buildDocumentLinks } from "@/lib/mcp/document-links";
import {
  KNOWLEDGE_BASE_DEFAULTS,
  buildKnowledgeBaseContext,
  findKnowledgeBase,
} from "@/lib/mcp/knowledge-base";
import { failure, json, runTool } from "@/lib/mcp/tool-result";
import {
  describeDocumentLocation,
  loadWorkspaceSnapshot,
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
  .describe(
    "Limit to one folder, by id or by path as shown in list_folders (e.g. 'Courses/CS101'; case-insensitive).",
  );

const recursiveInput = z
  .boolean()
  .default(true)
  .describe("With `folder`: include its subfolders (default true).");

const scopeInput = z
  .enum(["owned", "shared", "all"])
  .default("all")
  .describe(
    "owned = documents you own; shared = documents others own that you can open (shared with you, or filed into your folders); all = both.",
  );

const tagsInput = z
  .array(z.string())
  .optional()
  .describe(
    "Require all of these tags. Normalized to lowercase slugs (spaces and dashes become underscores, e.g. 'mcp-test' -> 'mcp_test'). Includes tags inherited from folders.",
  );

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

/** The fields every listing returns for a document. */
function documentSummary(document: WorkspaceDocument, tags: string[]) {
  return {
    id: document.id,
    title: document.title,
    path: document.path,
    folderId: document.folderId,
    folderPath: document.folderPath,
    source: document.source,
    role: document.role,
    ...(document.ownerUsername ? { ownerUsername: document.ownerUsername } : {}),
    visibility: document.visibility,
    tags,
    updatedAt: document.updatedAt,
  };
}

const includeLinksInput = z
  .boolean()
  .default(true)
  .describe(
    "Include `links` (outbound, backlinks, unresolved; each capped at 30 with true totals). Set false to skip the cost.",
  );

/** Links and backlinks of one document, resolved only within what the user can read. */
async function linksFor(
  userId: string,
  document: { id: string; title: string; markdown: string; updatedAt: Date },
  path: string,
) {
  const snapshot = await loadWorkspaceSnapshot(userId);

  return buildDocumentLinks({ ...document, path }, snapshot.documents);
}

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
        "Call first when a task depends on knowing the user, their projects, decisions or preferences. Returns the user's `.kb` knowledge base in one call: its README rules, its Index, and the notes most relevant to `task` (whole bodies within maxChars, with links to follow via read_document).",
      inputSchema: {
        task: z
          .string()
          .max(1000)
          .optional()
          .describe("A short description of what you are about to do or want to know. Omit for rules and index only."),
        includeRules: z
          .boolean()
          .default(true)
          .describe("Include the README rules (default true). Pass false if you already read them this session."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(KNOWLEDGE_BASE_DEFAULTS.maxLimit)
          .optional()
          .describe(`How many relevant notes to return (default ${KNOWLEDGE_BASE_DEFAULTS.limit}).`),
        maxChars: z
          .number()
          .int()
          .min(0)
          .max(KNOWLEDGE_BASE_DEFAULTS.maxMaxChars)
          .optional()
          .describe(
            `Character budget for the relevant notes' bodies (default ${KNOWLEDGE_BASE_DEFAULTS.maxChars}); notes that do not fit come without markdown.`,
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

        return json(
          buildKnowledgeBaseContext(snapshot, { task, includeRules, limit, maxChars, tags }),
        );
      }),
  );

  server.registerTool(
    "list_folders",
    {
      title: "List folders",
      description:
        "Show the folder tree the current user can see — their own folders and folders shared with them — as paths like 'Courses/CS101/Week 3', with ids, access, and how many documents each holds. Call this first when a request is about a place ('the CS101 todo', 'my work notes') so you can tell same-named documents in different folders apart. Pass includeDocuments to also list each folder's documents (titles and ids), i.e. the whole tree.",
      inputSchema: {
        folder: folderInput.describe(
          "Show only this folder's subtree, by id or path.",
        ),
        includeDocuments: z
          .boolean()
          .default(false)
          .describe("Also list the documents inside each folder (and, without `folder`, at the root)."),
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
        const rootDocuments: WorkspaceDocument[] = [];

        for (const document of snapshot.documents) {
          // A document whose folder the user cannot see shows at the root,
          // matching how its path is reported everywhere else.
          if (document.folderId && document.folderPath !== null) {
            const list = byFolder.get(document.folderId) ?? [];
            list.push(document);
            byFolder.set(document.folderId, list);
          } else {
            rootDocuments.push(document);
          }
        }

        const folders = snapshot.folders
          .filter((entry) => !scope || scope.has(entry.id))
          .map((entry) => {
            const documents = byFolder.get(entry.id) ?? [];
            return {
              id: entry.id,
              path: entry.path,
              parentId: entry.parentId,
              access: entry.access,
              ...(entry.ownerUsername ? { ownerUsername: entry.ownerUsername } : {}),
              documentCount: documents.length,
              ...(includeDocuments
                ? {
                    documents: documents
                      .map((document) => ({ id: document.id, title: document.title }))
                      .sort((a, b) => a.title.localeCompare(b.title)),
                  }
                : {}),
            };
          });

        return json({
          count: folders.length,
          folders,
          ...(scope
            ? {}
            : {
                rootDocumentCount: rootDocuments.length,
                ...(includeDocuments
                  ? {
                      rootDocuments: rootDocuments
                        .map((document) => ({ id: document.id, title: document.title }))
                        .sort((a, b) => a.title.localeCompare(b.title)),
                    }
                  : {}),
              }),
        });
      }),
  );

  server.registerTool(
    "list_documents",
    {
      title: "List documents",
      description:
        "List documents the current user can open, newest first (or by path). Each entry has its id, title, full `path` (folder path + title, e.g. 'Courses/CS101/Todo'), folder, whether it is owned or shared, your role, tags, and last update. Filter by folder (with or without subfolders), scope, and tags; page with limit/offset. Use search_documents to find by text.",
      inputSchema: {
        folder: folderInput,
        recursive: recursiveInput,
        scope: scopeInput,
        tags: tagsInput,
        sort: z
          .enum(["updated", "path"])
          .default("updated")
          .describe("updated = most recently changed first; path = alphabetical by path."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe("Maximum results to return (default 100)."),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Skip this many results, for paging (default 0)."),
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
        const requiredTags = tags ? normalizeTagList(tags) : [];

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
        const page = documents.slice(start, start + (limit ?? 100));

        return json({
          total: documents.length,
          offset: start,
          count: page.length,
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
        "Find documents the current user can open. Query words match whole words or word starts ('deploy' finds 'deployment'), ignoring case and accents; \"double quotes\" match an exact phrase. Searches title, aliases, summary, tags, folder path, headings and body, weighted in that order, so 'cs101 todo' finds the Todo note in a CS101 folder. Results are ranked: documents matching every word first, then partial matches, each listing matchedTerms and missedTerms. Each result has its full path, tags, and matching lines with 1-based line numbers for read_document's startLine/endLine. Filter by tags, folder (with subfolders by default), and scope. Provide at least a query, tags, or folder.",
      inputSchema: {
        query: z
          .string()
          .optional()
          .describe("Words or \"phrases\" to look for; common stop words are ignored."),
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
          .describe("Maximum results to return (default 20)."),
      },
    },
    async ({ query, tags, folder, recursive, scope, limit }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const parsed = parseSearchQuery(query ?? "");
        const terms = parsed.terms;
        const requiredTags = tags ? normalizeTagList(tags) : [];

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

        const matches = ranked.slice(0, limit ?? 20).map((match) => ({
          ...documentSummary(match.document, match.document.tags),
          ...(terms.length > 0
            ? { matchedTerms: match.matchedTerms, missedTerms: match.missedTerms }
            : {}),
          ...(match.hits.length > 0
            ? { hits: match.hits }
            : { preview: documentPreview(match.document.markdown) }),
        }));

        return json({
          query: query ?? null,
          terms: terms.map((term) => term.text),
          ...(parsed.ignoredTerms.length > 0
            ? { ignoredTerms: parsed.ignoredTerms }
            : {}),
          tags: requiredTags,
          folder: folder ?? null,
          scope,
          total: ranked.length,
          fullMatches: ranked.filter((match) => match.complete).length,
          count: matches.length,
          matches,
        });
      }),
  );

  server.registerTool(
    "get_outline",
    {
      title: "Get document outline",
      description:
        "Return a document's location (path, folder), tags, line count, and heading outline (level, text, slug, 1-based line) without its body. Use this to navigate a large document cheaply before reading a section with read_document (by heading, or by startLine/endLine from the outline). Also lists the documents it links to and that link to it.",
      inputSchema: {
        documentId: z.string().uuid().describe("The document id."),
        includeLinks: includeLinksInput,
      },
    },
    async ({ documentId, includeLinks }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const document = await getDocumentForUser(userId, documentId);

        if (!document) {
          return failure("Document not found or you do not have access.");
        }

        const [location, tagMap] = await Promise.all([
          describeDocumentLocation(userId, document),
          listTagsForDocumentIds([document.id]),
        ]);
        const links = includeLinks
          ? await linksFor(userId, document, location.path)
          : null;

        return json({
          id: document.id,
          title: document.title,
          ...location,
          tags: tagMap.get(document.id) ?? [],
          canEdit: document.access.canEdit,
          version: document.updatedAt,
          lineCount: countLines(document.markdown),
          headings: outlineWithLines(document.markdown),
          ...(links ? { links } : {}),
        });
      }),
  );

  server.registerTool(
    "read_document",
    {
      title: "Read a document",
      description:
        "Read a document's markdown, with its path (folder + title), tags, and total line count. By default returns the whole body; pass startLine/endLine (1-based, inclusive) or a heading to read only part of it (cheaper for large docs) — the response says which lines were returned. The returned `version` (updatedAt) lets you detect concurrent changes. Also returns `links`: documents it links to and that link to it, and, on your own documents, the CSS `snippets` styling it (see list_snippets).",
      inputSchema: {
        documentId: z.string().uuid().describe("The document id."),
        startLine: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe("1-based first line to return (with optional endLine)."),
        endLine: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe("1-based last line to return (inclusive)."),
        heading: z
          .string()
          .optional()
          .describe(
            "Return only the section under this heading (matched by text or slug), up to the next same/higher-level heading.",
          ),
        includeLinks: includeLinksInput,
      },
    },
    async ({ documentId, startLine, endLine, heading, includeLinks }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const document = await getDocumentForUser(userId, documentId);

        if (!document) {
          return failure("Document not found or you do not have access.");
        }

        const lineCount = countLines(document.markdown);
        let body = document.markdown;
        let lines: { startLine: number; endLine: number } | undefined;

        if (heading) {
          const section = sliceMarkdownByHeading(body, heading);

          if (section === null) {
            return failure(
              `No heading matching "${heading}" was found. Use get_outline to list headings.`,
            );
          }

          body = section.markdown;
          lines = { startLine: section.startLine, endLine: section.endLine };
        } else if (startLine) {
          if (endLine !== undefined && endLine < startLine) {
            return failure("endLine must be greater than or equal to startLine.");
          }

          body = sliceMarkdownByLineRange(body, startLine, endLine);
          lines = {
            startLine,
            endLine: Math.min(endLine ?? lineCount, lineCount),
          };
        }

        const [location, tagMap, snippets] = await Promise.all([
          describeDocumentLocation(userId, document),
          listTagsForDocumentIds([document.id]),
          // Only the owner sees which snippets style a document, as in the app.
          document.access.role === "owner"
            ? listDocumentSnippetsForOwner(userId, document.id)
            : null,
        ]);
        // Links come from the whole document, not the returned slice.
        const links = includeLinks
          ? await linksFor(userId, document, location.path)
          : null;

        return json({
          id: document.id,
          title: document.title,
          ...location,
          tags: tagMap.get(document.id) ?? [],
          version: document.updatedAt,
          canEdit: document.access.canEdit,
          lineCount,
          ...(lines ? { lines } : {}),
          markdown: body,
          ...(snippets && snippets.length > 0
            ? { snippets: snippets.map((row) => ({ id: row.snippetId, name: row.name, status: row.status })) }
            : {}),
          ...(links ? { links } : {}),
        });
      }),
  );

  server.registerTool(
    "list_deleted_documents",
    {
      title: "List deleted documents",
      description:
        "List documents the current user owns that are in the Bin (soft-deleted), newest deletion first, with ids to pass to restore_document.",
      inputSchema: {},
    },
    async (_args, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const deleted = await listArchivedDocumentsForUser(userId);

        return json({ count: deleted.length, documents: deleted });
      }),
  );

  server.registerTool(
    "list_versions",
    {
      title: "List document versions",
      description:
        "List a document's recent saved versions (history) — ids, reasons, timestamps, and a short preview. Pair with read_version to fetch a version's full content or restore_version to roll back. Requires edit access.",
      inputSchema: {
        documentId: z.string().uuid().describe("The document id."),
      },
    },
    async ({ documentId }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const versions = await listDocumentVersionsForUser(documentId, userId);

        return json({ documentId, count: versions.length, versions });
      }),
  );

  server.registerTool(
    "read_version",
    {
      title: "Read a document version",
      description:
        "Fetch the full title and markdown of a specific prior version (from list_versions). Useful for diffing against the current document before deciding whether to restore_version.",
      inputSchema: {
        documentId: z.string().uuid().describe("The document id."),
        versionId: z.string().uuid().describe("The version id."),
      },
    },
    async ({ documentId, versionId }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const version = await getDocumentVersionForUser(
          userId,
          documentId,
          versionId,
        );

        if (!version) {
          return failure("Version not found or you do not have access.");
        }

        return json(version);
      }),
  );

  server.registerTool(
    "search_assets",
    {
      title: "Search assets",
      description:
        "Find the current user's uploaded assets (images, PDFs, other files) to embed in documents. Filter by free text (matched in name/description/alt text), tags, and kind. Returns each asset's id, name, kind, description, alt text, tags, and size. Pass an id to read_asset to look at an image, or to embed_asset to place it in a document with styling.",
      inputSchema: {
        query: z
          .string()
          .optional()
          .describe("Text to match in asset name, description, or alt text."),
        tags: z
          .array(z.string())
          .optional()
          .describe(
            "Require all of these tags. Normalized to lowercase slugs (dashes become underscores).",
          ),
        kind: z
          .enum(["image", "pdf", "video", "file"])
          .optional()
          .describe(
            'Filter by asset kind. "file" is any other type, uploaded by users an admin allowed to upload any file type.',
          ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Maximum results to return (default 20)."),
      },
    },
    async ({ query, tags, kind, limit }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const assets = await listAssetsForUser(userId);
        const terms = parseSearchTerms(query ?? "");
        const requiredTags = tags ? normalizeTagList(tags) : [];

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
            description: asset.description ?? null,
            altText: asset.altText ?? null,
            tags: asset.tags,
            mimeType: asset.mimeType,
            sizeBytes: asset.sizeBytes,
          }));

        return json({ count: matches.length, assets: matches });
      }),
  );

  server.registerTool(
    "read_asset",
    {
      title: "View an asset",
      description:
        "Look at an uploaded image: returns the picture itself, scaled down, with its name, size, alt text and description. Takes the id from an embed in a document (`![[asset:<id>|…]]`) or from search_assets, for any asset the current user can open, including images in documents shared with them. PDFs, videos and other files return metadata only.",
      inputSchema: {
        assetId: z
          .string()
          .min(1)
          .max(500)
          .describe("The asset id, `asset:<id>`, or the whole `![[asset:<id>|…]]` embed."),
        maxDimension: z
          .number()
          .int()
          .positive()
          .optional()
          .describe(
            `Longest side of the returned image in pixels (default ${AGENT_IMAGE_DEFAULT_DIMENSION}, at most ${AGENT_IMAGE_MAX_DIMENSION}). Smaller costs less context.`,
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
