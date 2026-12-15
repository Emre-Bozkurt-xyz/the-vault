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
  normalizeTagList,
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
import { failure, json, runTool } from "@/lib/mcp/tool-result";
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

/**
 * Warnings about drawn fences this call wrote, when there are any: core's own
 * checks, and the drawing extensions' (a Mermaid diagram that doesn't parse).
 */
async function visualFields(markdown: string, before?: string) {
  const warnings = [...visualWarnings(markdown, before), ...(await extensionFenceWarnings(newDrawnFences(markdown, before)))]
    .sort((a, b) => a.line - b.line);
  return warnings.length > 0 ? { visualWarnings: warnings } : {};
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
        "Create a new document owned by the current user and return its id and path. Optionally provide a title, an initial markdown body (may include YAML frontmatter for tags/aliases/summary), and a folder to create it in (id or path from list_folders; you need to own the folder or have editor access to it). Without a folder it is created at the vault root. A document named '.template' in a folder (or an ancestor folder) is that folder's template: when you omit markdown the new document starts from it, filled in, and the result names the template; when you supply markdown it is kept and the result still names the template, so you can read it and follow its structure. Use edit_document/append_to_document afterwards to keep editing it.",
      inputSchema: {
        title: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .optional()
          .describe("Document title (defaults to 'Untitled document')."),
        markdown: z
          .string()
          .max(maxMarkdownLength)
          .optional()
          .describe(
            "Initial markdown body. Omit it to start from the folder's template when it has one; pass an empty string for a blank document.",
          ),
        folder: z
          .string()
          .min(1)
          .optional()
          .describe("Folder to create the document in, by id or path (e.g. 'Courses/CS101')."),
        now: z
          .string()
          .regex(LOCAL_TIMESTAMP_PATTERN)
          .refine(isLocalTimestamp, "Not a real date and time")
          .optional()
          .describe(
            "The user's local date and time as YYYY-MM-DDTHH:mm:ss (no timezone), used to fill a folder template's date and time placeholders. Defaults to the server's clock, which may be in another timezone.",
          ),
      },
    },
    async ({ title, markdown, folder, now }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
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
          ...(await visualFields(plan.markdown ?? "")),
        });
      }),
  );

  server.registerTool(
    "move_document",
    {
      title: "Move a document",
      description:
        "Move a document into a folder (by id or path from list_folders), or to the vault root by passing folder: null. Requires edit access to the document and owner/editor access to the target folder. Folder default tags are re-applied for the new location.",
      inputSchema: {
        documentId: z.string().uuid().describe("The document id."),
        folder: z
          .string()
          .min(1)
          .nullable()
          .describe("Target folder id or path, or null for the vault root."),
      },
    },
    async ({ documentId, folder }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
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

        return json({ ok: true, folderPath: target?.path ?? null });
      }),
  );

  server.registerTool(
    "create_folder",
    {
      title: "Create a folder",
      description:
        "Create a folder owned by the current user, at the root or inside one of their own folders (by id or path). Returns the new folder's id and path, ready for create_document/move_document.",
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
          .describe("Parent folder id or path; omit for the root. Must be a folder you own."),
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
        "Update a document's title and/or frontmatter metadata (tags, summary, status, project, aliases) — the structured 'properties', NOT the body. Use edit_document for body content. Only the fields you pass are changed; pass an empty string/array to clear a field. Tags are normalized to slugs; other frontmatter fields you didn't author are preserved.",
      inputSchema: {
        documentId: z.string().uuid().describe("The document id."),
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
            "Replacement tag list. Each tag is normalized to a lowercase slug — spaces and dashes become underscores (e.g. 'mcp-test' -> 'mcp_test'). Pass [] to clear.",
          ),
        summary: z
          .string()
          .max(500)
          .optional()
          .describe("Summary. Empty string clears."),
        status: z
          .string()
          .max(80)
          .optional()
          .describe("Status. Empty string clears."),
        project: z
          .string()
          .max(80)
          .optional()
          .describe("Project. Empty string clears."),
        aliases: z
          .array(z.string())
          .optional()
          .describe("Replacement alias list. [] clears."),
      },
    },
    async (
      { documentId, title, tags, summary, status, project, aliases },
      extra,
    ) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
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
              tags: tags !== undefined ? normalizeTagList(tags) : current.tags,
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

        return json({ ok: true, updated });
      }),
  );

  server.registerTool(
    "delete_document",
    {
      title: "Delete a document",
      description:
        "Archive (soft-delete) a document the current user owns. A version snapshot is saved first, so the delete is recoverable from the document's history. Only the owner can delete.",
      inputSchema: {
        documentId: z.string().uuid().describe("The document id to delete."),
      },
    },
    async ({ documentId }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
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
        "Un-archive a previously deleted (soft-deleted) document. Owner only. Use this to reverse delete_document.",
      inputSchema: {
        documentId: z.string().uuid().describe("The deleted document id."),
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
        "Roll a document back to a prior version (from list_versions). Snapshots the current state first, so this is itself reversible. Note: this resets the live editor session for the document.",
      inputSchema: {
        documentId: z.string().uuid().describe("The document id."),
        versionId: z.string().uuid().describe("The version id to restore."),
      },
    },
    async ({ documentId, versionId }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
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
        "Insert one of the user's assets (found via search_assets) into a document as a styled embed. Choose alignment and width, and optionally add a caption. Placement: by default appended at the end; pass `after` to place it immediately after a unique snippet of existing text (precise positioning, like edit_document anchors), or `heading` to place it at the end of a section. The asset must belong to the current user; the document↔asset link is created automatically (required for collaborators/public viewers to load the image).",
      inputSchema: {
        documentId: z.string().uuid().describe("The document to embed into."),
        assetId: z
          .string()
          .uuid()
          .describe("The asset id (from search_assets)."),
        after: z
          .string()
          .min(1)
          .optional()
          .describe(
            "Place the embed immediately after this unique snippet of existing document text. Must match exactly once. Takes precedence over `heading`.",
          ),
        align: z
          .enum(["left", "center", "right"])
          .default("center")
          .describe("Horizontal alignment."),
        width: z
          .enum(["small", "medium", "large", "full"])
          .default("large")
          .describe("Display width preset."),
        caption: z
          .string()
          .max(240)
          .optional()
          .describe("Optional caption shown beneath the asset."),
        alt: z
          .string()
          .max(240)
          .optional()
          .describe("Optional alt text (defaults to the asset's own alt text)."),
        heading: z
          .string()
          .optional()
          .describe(
            "Place the embed at the end of this heading's section (matched by text or slug); otherwise appended at the document end.",
          ),
      },
    },
    async (
      { documentId, assetId, align, width, caption, alt, after, heading },
      extra,
    ) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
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
        "Apply one or more anchored search/replace edits to a document. Each edit's `old_string` must match a UNIQUE span of the current text (read it first with read_document/get_outline); include enough surrounding context to be unambiguous. Do not resend the whole document. All edits apply atomically. If an anchor no longer matches (someone edited concurrently), the call fails and you should re-read and retry.",
      inputSchema: {
        documentId: z.string().uuid().describe("The document id."),
        edits: z
          .array(
            z.object({
              old_string: z
                .string()
                .min(1)
                .describe("Exact unique text to replace."),
              new_string: z.string().describe("Replacement text."),
            }),
          )
          .min(1)
          .describe("Edits applied atomically in one revision."),
      },
    },
    async ({ documentId, edits }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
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

        return json({ ok: true, applied, length: markdown.length, ...(await visualFields(markdown, before)) });
      }),
  );

  server.registerTool(
    "append_to_document",
    {
      title: "Append to a document",
      description:
        "Append markdown to the end of a document (a separating newline is added as needed). Use this for additions that don't need to target a specific location — it can't fail on stale anchors.",
      inputSchema: {
        documentId: z.string().uuid().describe("The document id."),
        markdown: z.string().min(1).describe("Markdown to append."),
      },
    },
    async ({ documentId, markdown }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        let before = "";
        const result = await withLiveDocumentText(
          userId,
          documentId,
          (ytext) => {
            before = ytext.toString();
            appendMarkdown(ytext, markdown);
          },
        );

        return json({ ok: true, length: result.markdown.length, ...(await visualFields(result.markdown, before)) });
      }),
  );

  server.registerTool(
    "insert_at_heading",
    {
      title: "Insert under a heading",
      description:
        "Insert markdown into the section owned by a heading (matched by text or slug). `section_start` places it right after the heading line; `section_end` places it at the end of that section. Use get_outline to discover headings.",
      inputSchema: {
        documentId: z.string().uuid().describe("The document id."),
        heading: z.string().min(1).describe("Heading text or slug to target."),
        markdown: z.string().min(1).describe("Markdown to insert."),
        position: z
          .enum(["section_start", "section_end"])
          .default("section_end")
          .describe("Where within the section to insert."),
      },
    },
    async ({ documentId, heading, markdown, position }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);

        // Surface a clear not-found/forbidden before opening a collab session.
        const document = await getDocumentForUser(userId, documentId);

        if (!document) {
          return failure("Document not found or you do not have access.");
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

        return json({ ok: true, length: result.markdown.length, ...(await visualFields(result.markdown, before)) });
      }),
  );
}
