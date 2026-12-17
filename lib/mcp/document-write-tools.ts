import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import {
  archiveDocumentForUser,
  createDocumentForUser,
  getDocumentForUser,
  restoreArchivedDocumentForUser,
  restoreDocumentVersionForUser,
  setDocumentTitleForUser,
} from "@/server/documents-data";
import { getAssetForUser, linkAssetToDocument } from "@/server/assets";
import {
  parseDocumentMetadata,
  updateDocumentMetadataFrontmatter,
} from "@/lib/content-metadata";
import {
  formatAssetEmbedSource,
  type AssetEmbedAttributes,
} from "@/lib/asset-embeds";
import { maxMarkdownLength } from "@/lib/markdown";
import { resolveFolderRef } from "@/lib/folder-paths";
import { isLocalTimestamp, LOCAL_TIMESTAMP_PATTERN } from "@/lib/template-macros";
import { templateResultFields } from "@/lib/mcp/template-result";
import { planMcpDocumentBody } from "@/server/folder-templates-data";
import { resolveMcpUserId } from "@/lib/mcp/user";
import { withLiveDocumentText } from "@/lib/collab-write";
import {
  appendMarkdown,
  applyAnchoredEdits,
  insertAtHeading,
  insertBlockAfterText,
  replaceYTextMinimal,
} from "@/lib/mcp/document-edits";
import { ADDS, CHANGES } from "@/lib/mcp/annotations";
import { pathLinkWarnings } from "@/lib/mcp/document-links";
import { DOCUMENT_NOT_FOUND, isId, splitDocumentPath } from "@/lib/mcp/document-ref";
import { documentIdInput, tagsFromList } from "@/lib/mcp/inputs";
import { failure, json, runTool } from "@/lib/mcp/tool-result";
import { describeDocumentLocation, listReadablePaths, resolveDocumentId } from "@/lib/mcp/workspace-context";
import { documentPath } from "@/lib/mcp/workspace-index";
import { extensionFenceWarnings } from "@/lib/extension-host/server";
import { newDrawnFences, visualWarnings } from "@/lib/visuals/check";
import {
  createFolderForUser,
  listAccessibleFoldersForUser,
  moveDocumentToFolderForUser,
  type AccessibleFolder,
} from "@/server/folders-data";

/** Resolves a folder id-or-path, throwing a readable error when it is unknown. */
async function resolveFolderForUser(
  userId: string,
  ref: string,
): Promise<AccessibleFolder> {
  const resolved = resolveFolderRef(await listAccessibleFoldersForUser(userId), ref);

  if (!resolved.ok) {
    throw new Error(resolved.error);
  }

  return resolved.folder;
}

/** Where a document is now, after a move or a new title. */
async function currentPath(userId: string, documentId: string): Promise<string | undefined> {
  const document = await getDocumentForUser(userId, documentId);
  return document ? (await describeDocumentLocation(userId, document)).path : undefined;
}

/**
 * Warnings about drawn fences this call wrote, when there are any: core's own
 * checks, and the drawing extensions' (a Mermaid diagram that doesn't parse).
 */
async function visualFields(markdown: string, before?: string) {
  const warnings = [...visualWarnings(markdown, before), ...(await extensionFenceWarnings(newDrawnFences(markdown, before)))]
    .sort((a, b) => a.line - b.line);
  return warnings.length > 0 ? { visualWarnings: warnings } : {};
}

/** What the agent should put right in the text it just wrote. */
async function warningFields(userId: string, markdown: string, before = "") {
  // The listing is only worth its query when a link could be a path.
  const linkWarnings = /\[\[[^\]\n|]*\//.test(markdown)
    ? pathLinkWarnings(markdown, before, await listReadablePaths(userId))
    : [];
  return {
    ...(await visualFields(markdown, before)),
    ...(linkWarnings.length > 0 ? { linkWarnings } : {}),
  };
}

/**
 * Registers the Phase 2 (write) Vault document tools. Writes go through the
 * collaboration server as a Yjs participant (see {@link withLiveDocumentText}),
 * so they merge conflict-free with anyone editing live and reuse the existing
 * persistence/versioning pipeline. Edits never resend the whole document.
 */
export function registerVaultDocumentWriteTools(server: McpServer): void {
  server.registerTool(
    "create_document",
    {
      title: "Create a document",
      description:
        "Create a document owned by the user. Read the guide 'writing-notes' first, once per conversation. A folder can have a template (a document named '.template' in it or above it): omit `markdown` to start from it, filled in. When you write the text yourself the result still names the template, so you can follow its structure.",
      annotations: ADDS,
      inputSchema: {
        title: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .optional()
          .describe("Defaults to 'Untitled document'."),
        path: z
          .string()
          .trim()
          .min(1)
          .max(2_000)
          .optional()
          .describe("Instead of title and folder: both in one, e.g. 'Courses/CS101/Todo'."),
        markdown: z
          .string()
          .max(maxMarkdownLength)
          .optional()
          .describe(
            "The text, which may start with YAML frontmatter (tags, aliases, summary). An empty string makes a blank document.",
          ),
        folder: z
          .string()
          .min(1)
          .optional()
          .describe("Folder path or id; omit for the root."),
        now: z
          .string()
          .regex(LOCAL_TIMESTAMP_PATTERN)
          .refine(isLocalTimestamp, "Not a real date and time")
          .optional()
          .describe(
            "The user's local time, YYYY-MM-DDTHH:mm:ss, for a template's dates. Defaults to the server's clock, which may be in another timezone.",
          ),
      },
    },
    async ({ title: givenTitle, path, markdown, folder: givenFolder, now }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        if (path !== undefined && (givenTitle !== undefined || givenFolder !== undefined)) {
          return failure("Pass either path, or title and folder.");
        }
        const { title, folder } =
          path === undefined ? { title: givenTitle, folder: givenFolder } : splitDocumentPath(path);
        const target = folder ? await resolveFolderForUser(userId, folder) : null;

        if (target && target.access === "viewer") {
          return failure(
            `You can view "${target.path}" but not add documents to it.`,
          );
        }

        // The folder's template (nearest `.template` this user can read), if any.
        const plan = await planMcpDocumentBody(userId, {
          title,
          markdown,
          folderId: target?.id ?? null,
          now,
        });

        const { id, title: createdTitle } = await createDocumentForUser(userId, {
          title,
          markdown: plan.markdown,
          folderId: target?.id ?? null,
        });

        return json({
          ok: true,
          id,
          path: documentPath(target?.path ?? null, createdTitle),
          ...templateResultFields(plan),
          ...(await warningFields(userId, plan.markdown ?? "")),
        });
      }),
  );

  server.registerTool(
    "move_document",
    {
      title: "Move a document",
      description:
        "Move a document into a folder, or to the root with folder: null. Needs edit access to both. The new folder's default tags apply.",
      annotations: ADDS,
      inputSchema: {
        documentId: documentIdInput,
        folder: z
          .string()
          .min(1)
          .nullable()
          .describe("Folder path or id, or null for the root."),
      },
    },
    async ({ documentId: ref, folder }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const documentId = await resolveDocumentId(userId, ref);
        const target = folder ? await resolveFolderForUser(userId, folder) : null;
        const moved = await moveDocumentToFolderForUser(
          userId,
          documentId,
          target?.id ?? null,
        );

        if (!moved) {
          return failure(
            target
              ? `Document not found or not editable by you, or you cannot add documents to "${target.path}".`
              : "Document not found or you cannot edit it.",
          );
        }

        // Agents address documents by path, so a new one is worth knowing.
        return json({ ok: true, path: await currentPath(userId, documentId) });
      }),
  );

  server.registerTool(
    "create_folder",
    {
      title: "Create a folder",
      description:
        "Create a folder, at the root or inside one the user owns.",
      annotations: ADDS,
      inputSchema: {
        name: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .refine((name) => !name.includes("/"), "Folder names cannot contain '/'.")
          .describe("Folder name (no slashes)."),
        parent: z
          .string()
          .min(1)
          .optional()
          .describe("Parent folder path or id; omit for the root."),
      },
    },
    async ({ name, parent }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const parentFolder = parent ? await resolveFolderForUser(userId, parent) : null;

        if (parentFolder && parentFolder.access !== "owner") {
          return failure(
            `Only the owner can add subfolders to "${parentFolder.path}".`,
          );
        }

        const created = await createFolderForUser(userId, {
          name,
          parentId: parentFolder?.id ?? null,
        });

        if (!created) {
          return failure("Parent folder not found or not owned by you.");
        }

        return json({
          ok: true,
          id: created.id,
          path: parentFolder ? `${parentFolder.path}/${name}` : name,
        });
      }),
  );

  server.registerTool(
    "update_document",
    {
      title: "Update document properties",
      description:
        "Change a document's title or its properties (tags, summary, status, project, aliases), not its text. Only what you pass changes; an empty string or list clears a property.",
      annotations: CHANGES,
      inputSchema: {
        documentId: documentIdInput,
        title: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .optional()
          .describe("New title."),
        tags: z
          .array(z.string())
          .optional()
          .describe(
            "The whole new tag list. Spaces and dashes become underscores.",
          ),
        summary: z
          .string()
          .max(500)
          .optional()
          .describe("One line on what a reader gets from it."),
        status: z
          .string()
          .max(80)
          .optional(),
        project: z
          .string()
          .max(80)
          .optional(),
        aliases: z
          .array(z.string())
          .optional()
          .describe("The whole new list of other names it is found by."),
      },
    },
    async (
      { documentId: ref, title, tags, summary, status, project, aliases },
      extra,
    ) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const documentId = await resolveDocumentId(userId, ref);
        const updated: string[] = [];

        if (title !== undefined) {
          const ok = await setDocumentTitleForUser(userId, documentId, title);

          if (!ok) {
            return failure("Document not found or you cannot edit it.");
          }

          updated.push("title");
        }

        const frontmatterTouched =
          tags !== undefined ||
          summary !== undefined ||
          status !== undefined ||
          project !== undefined ||
          aliases !== undefined;

        if (frontmatterTouched) {
          await withLiveDocumentText(userId, documentId, (ytext) => {
            const current = parseDocumentMetadata(ytext.toString());
            const merged = {
              tags: tags !== undefined ? tagsFromList(tags) : current.tags,
              aliases:
                aliases !== undefined
                  ? aliases.map((alias) => alias.trim()).filter(Boolean)
                  : current.aliases,
              summary:
                summary !== undefined ? summary.trim() || null : current.summary,
              status:
                status !== undefined ? status.trim() || null : current.status,
              project:
                project !== undefined ? project.trim() || null : current.project,
            };
            const nextMarkdown = updateDocumentMetadataFrontmatter(
              ytext.toString(),
              merged,
            );
            replaceYTextMinimal(ytext, nextMarkdown);
          });

          updated.push("metadata");
        }

        if (updated.length === 0) {
          return failure("Provide at least one field to update.");
        }

        return json({
          ok: true,
          updated,
          ...(title !== undefined ? { path: await currentPath(userId, documentId) } : {}),
        });
      }),
  );

  server.registerTool(
    "delete_document",
    {
      title: "Delete a document",
      description:
        "Move a document the user owns to the Bin. restore_document brings it back.",
      annotations: CHANGES,
      inputSchema: {
        documentId: documentIdInput,
      },
    },
    async ({ documentId: ref }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const documentId = await resolveDocumentId(userId, ref);
        const archived = await archiveDocumentForUser(userId, documentId);

        if (!archived) {
          return failure(
            "Document not found, already deleted, or you are not its owner.",
          );
        }

        return json({ ok: true, deleted: true });
      }),
  );

  server.registerTool(
    "restore_document",
    {
      title: "Restore a deleted document",
      description:
        "Bring a document back from the Bin.",
      annotations: ADDS,
      inputSchema: {
        documentId: z.string().min(1).max(100).describe("From list_deleted_documents."),
      },
    },
    async ({ documentId }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const restored = await restoreArchivedDocumentForUser(userId, documentId);

        if (!restored) {
          return failure(
            "Document not found, not deleted, or you are not its owner.",
          );
        }

        return json({ ok: true, restored: true });
      }),
  );

  server.registerTool(
    "restore_version",
    {
      title: "Restore a prior version",
      description:
        "Put a document back to a saved version. The current text is saved first, so this can be undone too. Anyone editing it live is reset.",
      annotations: CHANGES,
      inputSchema: {
        documentId: documentIdInput,
        versionId: z.string().min(1).max(100).describe("From list_versions."),
      },
    },
    async ({ documentId: ref, versionId }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const documentId = await resolveDocumentId(userId, ref);
        const ok = await restoreDocumentVersionForUser(
          userId,
          documentId,
          versionId,
        );

        if (!ok) {
          return failure(
            "Document or version not found, or you cannot edit this document.",
          );
        }

        return json({ ok: true, restored: true });
      }),
  );

  server.registerTool(
    "embed_asset",
    {
      title: "Embed an asset",
      description:
        "Place one of the user's uploaded files in a document: at the end, at the end of a `heading`'s section, or right `after` some text. Use this rather than writing the embed yourself: it also lets the document's other readers load the file.",
      annotations: ADDS,
      inputSchema: {
        documentId: documentIdInput,
        assetId: z
          .string()
          .refine(isId, "Not an asset id; search_assets gives them.")
          .describe("From search_assets."),
        after: z
          .string()
          .min(1)
          .optional()
          .describe(
            "Exact text in the document, found once, to place it after.",
          ),
        align: z
          .enum(["left", "center", "right"])
          .default("center"),
        width: z
          .enum(["small", "medium", "large", "full"])
          .default("large"),
        caption: z
          .string()
          .max(240)
          .optional()
          .describe("Shown beneath it."),
        alt: z
          .string()
          .max(240)
          .optional()
          .describe("Defaults to the file's own alt text."),
        heading: z
          .string()
          .optional()
          .describe(
            "Heading whose section it goes at the end of.",
          ),
      },
    },
    async (
      { documentId: ref, assetId, align, width, caption, alt, after, heading },
      extra,
    ) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const documentId = await resolveDocumentId(userId, ref);
        const asset = await getAssetForUser(userId, assetId);

        const attributes: AssetEmbedAttributes = {
          layout: "block",
          align,
          width,
          customWidth: null,
          caption: caption?.trim() || null,
          alt: alt?.trim() || asset.altText || null,
        };
        const source = formatAssetEmbedSource(
          { assetId, label: asset.displayName },
          attributes,
        );

        let placed = true;
        await withLiveDocumentText(userId, documentId, (ytext) => {
          if (after) {
            insertBlockAfterText(ytext, after, source);
          } else if (heading) {
            placed = insertAtHeading(ytext, heading, source, "section_end");
          } else {
            appendMarkdown(ytext, source);
          }
        });

        if (!placed) {
          return failure(`No heading matching "${heading}" was found.`);
        }

        // Reconcile only prunes; the asset→document link is created explicitly,
        // mirroring the editor's embed flow.
        await linkAssetToDocument({
          documentId,
          assetId,
          linkedBy: userId,
        });

        return json({ ok: true, embedded: assetId });
      }),
  );

  server.registerTool(
    "edit_document",
    {
      title: "Edit a document",
      description:
        "Replace exact pieces of a document's text. Read the guide 'writing-notes' first, once per conversation. Each `old_string` must be found exactly once, so read that part first and include enough around it. All edits apply together or not at all, and merge with anyone typing.",
      annotations: CHANGES,
      inputSchema: {
        documentId: documentIdInput,
        edits: z
          .array(
            z.object({
              old_string: z
                .string()
                .min(1)
                .describe("Exact text, found once."),
              new_string: z.string(),
            }),
          )
          .min(1),
      },
    },
    async ({ documentId: ref, edits }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const documentId = await resolveDocumentId(userId, ref);
        let applied = 0;
        let before = "";

        const { markdown } = await withLiveDocumentText(
          userId,
          documentId,
          (ytext) => {
            before = ytext.toString();
            applied = applyAnchoredEdits(
              ytext,
              edits.map((edit) => ({
                oldString: edit.old_string,
                newString: edit.new_string,
              })),
            );
          },
        );

        return json({ ok: true, applied, length: markdown.length, ...(await warningFields(userId, markdown, before)) });
      }),
  );

  server.registerTool(
    "append_to_document",
    {
      title: "Append to a document",
      description:
        "Add Markdown at the end of a document, as its own block. Read the guide 'writing-notes' first, once per conversation.",
      annotations: ADDS,
      inputSchema: {
        documentId: documentIdInput,
        markdown: z.string().min(1),
      },
    },
    async ({ documentId: ref, markdown }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const documentId = await resolveDocumentId(userId, ref);
        let before = "";
        const result = await withLiveDocumentText(
          userId,
          documentId,
          (ytext) => {
            before = ytext.toString();
            appendMarkdown(ytext, markdown);
          },
        );

        return json({ ok: true, length: result.markdown.length, ...(await warningFields(userId, result.markdown, before)) });
      }),
  );

  server.registerTool(
    "insert_at_heading",
    {
      title: "Insert under a heading",
      description:
        "Add Markdown at the start or end of the section under a heading.",
      annotations: ADDS,
      inputSchema: {
        documentId: documentIdInput,
        heading: z.string().min(1).describe("The heading's text."),
        markdown: z.string().min(1),
        position: z
          .enum(["section_start", "section_end"])
          .default("section_end"),
      },
    },
    async ({ documentId: ref, heading, markdown, position }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const documentId = await resolveDocumentId(userId, ref);

        // Surface a clear not-found/forbidden before opening a collab session.
        const document = await getDocumentForUser(userId, documentId);

        if (!document) {
          return failure(DOCUMENT_NOT_FOUND);
        }

        let inserted = false;
        let before = "";
        const result = await withLiveDocumentText(
          userId,
          documentId,
          (ytext) => {
            before = ytext.toString();
            inserted = insertAtHeading(ytext, heading, markdown, position);
          },
        );

        if (!inserted) {
          return failure(`No heading matching "${heading}" was found.`);
        }

        return json({ ok: true, length: result.markdown.length, ...(await warningFields(userId, result.markdown, before)) });
      }),
  );
}
