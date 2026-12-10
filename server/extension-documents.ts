import "server-only";

import { and, eq, ilike, isNull, or } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/db";
import {
  documentMetadata,
  documentPermissions,
  documentTags,
  documents,
  folders,
  tags,
} from "@/db/schema";
import { buildFolderPaths, resolveFolderRef } from "@/lib/folder-paths";
import { localTimestampOf, placeAtCursor } from "@/lib/template-macros";
import { withLiveDocumentText } from "@/lib/collab-write";
import type { ExtensionAgentFolderDocument } from "@/lib/extensions/types";
import { replaceYTextMinimal } from "@/lib/mcp/document-edits";
import {
  describeDocumentLocation,
  loadWorkspaceSnapshot,
  resolveFolderScope,
} from "@/lib/mcp/workspace-context";
import { canEditFolderContents, getDocumentAccess } from "@/lib/permissions";
import { getDocumentForUser } from "@/server/documents-data";
import { syncDocumentMetadata } from "@/server/content-metadata";
import { publishDocumentsChanged } from "@/server/workspace-tree-live";
import {
  authorNameForUser,
  fillFolderTemplateMacros,
  resolveFolderTemplateForUser,
} from "@/server/folder-templates-data";
import { listAccessibleFoldersForUser } from "@/server/folders-data";

/**
 * Document services for extensions (`docs/23_EXTENSION_SDK_PLAN.md` §8), for
 * callers that have **already authenticated** the user: the extension action
 * dispatcher and the settings page builder. Extensions never reach these
 * directly; they get them, gated by their declared permissions, through the
 * action context. Generic on purpose: the dictionary builds definitions from
 * them, and nothing here knows what a definition is.
 *
 * Deliberately `server-only` and not `"use server"`. Every export of a
 * `"use server"` module is registered as a callable server action, and these
 * take a `userId` argument — exported from such a module, their only
 * protection would be that no client bundle happens to contain their action id.
 */

const titleSchema = z.string().trim().min(1).max(200);
const folderIdSchema = z.string().uuid();

export type ExtensionDocumentSummary = {
  documentId: string;
  title: string;
  aliases: string[];
  summary: string | null;
};

/**
 * Every document carrying `tagSlug` that the user can read — their own, shared
 * with them, or public — with its aliases and summary.
 *
 * Read-access scoping mirrors `listWikiLinkResolutionsForUser`: a document the
 * user cannot open must not appear in a listing either. The tag may come from
 * the document's frontmatter or from a folder's default tags; both land in
 * `document_tags`.
 */
export async function listDocumentsByTagForUser(
  userId: string,
  tagSlug: string,
): Promise<ExtensionDocumentSummary[]> {
  const rows = await db
    .selectDistinct({
      documentId: documents.id,
      title: documents.title,
      aliases: documentMetadata.aliases,
      summary: documentMetadata.summary,
    })
    .from(documents)
    .innerJoin(documentTags, eq(documentTags.documentId, documents.id))
    .innerJoin(tags, eq(documentTags.tagId, tags.id))
    .leftJoin(documentMetadata, eq(documentMetadata.documentId, documents.id))
    .leftJoin(
      documentPermissions,
      and(
        eq(documentPermissions.documentId, documents.id),
        eq(documentPermissions.userId, userId),
      ),
    )
    .where(
      and(
        eq(tags.slug, tagSlug),
        isNull(documents.deletedAt),
        or(
          eq(documents.ownerId, userId),
          eq(documentPermissions.userId, userId),
          eq(documents.visibility, "public"),
        ),
      ),
    )
    .orderBy(documents.title);

  return rows.map((row) => ({
    documentId: row.documentId,
    title: row.title,
    aliases: Array.isArray(row.aliases) ? row.aliases : [],
    summary: row.summary ?? null,
  }));
}

/**
 * A document the user owns whose title equals `title`, ignoring case, or
 * null. Owned only: this answers "have I already made this", not "does one
 * exist somewhere".
 */
export async function findOwnedDocumentByTitleForUser(
  userId: string,
  title: string,
): Promise<{ documentId: string; title: string } | null> {
  const parsed = titleSchema.safeParse(title);
  if (!parsed.success) return null;

  const [existing] = await db
    .select({ id: documents.id, title: documents.title })
    .from(documents)
    .where(
      and(
        eq(documents.ownerId, userId),
        isNull(documents.deletedAt),
        ilike(documents.title, parsed.data.replace(/[%_\\]/g, "\\$&")),
      ),
    )
    .limit(1);

  return existing ? { documentId: existing.id, title: existing.title } : null;
}

/**
 * Creates a document the user owns, filed in the first of `folderIds` they may
 * add to, else at their vault root. A folder the user can no longer file into
 * falls back rather than failing: a stale setting must not break authoring.
 * Every candidate is permission-checked here, so callers may pass folder ids
 * straight from a client.
 */
export async function createDocumentForUser(
  userId: string,
  input: {
    title: string;
    markdown: string;
    folderIds?: ReadonlyArray<string | null | undefined>;
    folder?: string;
    inTemplate?: boolean;
  },
): Promise<{ documentId: string; title: string; path: string }> {
  const title = titleSchema.parse(input.title);
  let folderId: string | null = null;
  const visible = await listAccessibleFoldersForUser(userId);

  if (input.folder) {
    // Only folders the user can see resolve, so the error never reveals others.
    const resolved = resolveFolderRef(visible, input.folder);
    if (!resolved.ok) throw new Error(resolved.error);
    if (!(await canEditFolderContents(userId, resolved.folder.id))) {
      throw new Error("You cannot add documents to that folder.");
    }
    folderId = resolved.folder.id;
  } else {
    for (const candidate of input.folderIds ?? []) {
      const parsed = folderIdSchema.safeParse(candidate);
      if (parsed.success && (await canEditFolderContents(userId, parsed.data))) {
        folderId = parsed.data;
        break;
      }
    }
  }

  let markdown = input.markdown;
  if (input.inTemplate && folderId) {
    const template = await resolveFolderTemplateForUser(userId, folderId);
    if (template) {
      const filled = await fillFolderTemplateMacros(template.markdown, {
        userId,
        author: await authorNameForUser(userId),
        title,
        folderId,
        now: localTimestampOf(new Date()),
      });
      markdown = placeAtCursor(filled, input.markdown);
    }
  }

  const [created] = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(documents)
      .values({ ownerId: userId, folderId, title, markdown })
      .returning({ id: documents.id });
    await tx.insert(documentPermissions).values({
      documentId: row.id,
      userId,
      role: "owner",
    });
    return [row];
  });

  // Populates `document_tags` and metadata, so the new document resolves with
  // its tags (e.g. as a definition, and therefore previews) without waiting
  // for its first save.
  await syncDocumentMetadata({ documentId: created.id, markdown });
  // The file tree hears about it live; no layout re-render needed.
  await publishDocumentsChanged([created.id]);

  const folderPath = folderId ? visible.find((folder) => folder.id === folderId)?.path ?? null : null;
  return { documentId: created.id, title, path: folderPath ? `${folderPath}/${title}` : title };
}

/**
 * The user's own folders as display paths, for a `folder` settings field.
 * Owned folders only: a setting is a personal default, and offering a
 * collaborator's folder would make a stale setting the common case.
 */
export async function listOwnedFolderOptionsForUser(userId: string) {
  const rows = await db
    .select({ id: folders.id, name: folders.name, parentId: folders.parentId })
    .from(folders)
    .where(and(eq(folders.ownerId, userId), isNull(folders.deletedAt)))
    .orderBy(folders.name);
  const paths = buildFolderPaths(rows);

  return rows
    .map((row) => ({
      id: row.id,
      name: row.name,
      parentId: row.parentId,
      path: paths.get(row.id) ?? row.name,
    }))
    .sort((first, second) => first.path.localeCompare(second.path));
}

/** Generic document options for extension settings (owned, non-Bin only). */
export async function listOwnedDocumentOptionsForUser(userId: string) {
  const rows = await db.select({ id: documents.id, title: documents.title })
    .from(documents)
    .where(and(eq(documents.ownerId, userId), isNull(documents.deletedAt)))
    .orderBy(documents.title, documents.id);
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = row.title.toLocaleLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return rows.map((row) => ({
    id: row.id,
    title: counts.get(row.title.toLocaleLowerCase())! > 1
      ? `${row.title} · ${row.id.slice(0, 8)}`
      : row.title,
  }));
}

export async function isOwnedDocumentForUser(userId: string, documentId: string): Promise<boolean> {
  const [row] = await db.select({ id: documents.id }).from(documents)
    .where(and(eq(documents.id, documentId), eq(documents.ownerId, userId), isNull(documents.deletedAt)))
    .limit(1);
  return Boolean(row);
}

/**
 * Documents the user can open, all or under `folderRef` (an id or a display
 * path), with their Markdown, for `documents.listWithMarkdown`. The same
 * snapshot the MCP listing tools read, so an extension sees exactly what an
 * agent would.
 */
export async function listFolderDocumentsForUser(
  userId: string,
  folderRef: string | undefined,
  recursive: boolean,
): Promise<ExtensionAgentFolderDocument[]> {
  const snapshot = await loadWorkspaceSnapshot(userId);
  const folderIds = folderRef
    ? resolveFolderScope(snapshot.folders, folderRef, recursive).folderIds
    : null;

  return snapshot.documents
    .filter((document) => folderIds === null || (document.folderId !== null && folderIds.has(document.folderId)))
    .map((document) => ({
      documentId: document.id,
      title: document.title,
      folderPath: document.folderPath,
      path: document.path,
      markdown: document.markdown,
      canEdit: document.role !== "viewer",
    }));
}

/** One readable document with its Markdown, for `documents.read`; null otherwise. */
export async function readExtensionDocumentForUser(
  userId: string,
  documentId: string,
): Promise<ExtensionAgentFolderDocument | null> {
  const document = await getDocumentForUser(userId, documentId);
  if (!document) return null;

  const location = await describeDocumentLocation(userId, document);
  return {
    documentId: document.id,
    title: document.title,
    folderPath: location.folderPath,
    path: location.path,
    markdown: document.markdown,
    canEdit: document.access.canEdit,
  };
}

/**
 * `documents.update`: read-modify-write inside the document's live session, so
 * `update` sees the text collaborators see and its result lands as a minimal
 * CRDT change. A document the user cannot edit reads as missing.
 */
export async function updateExtensionDocumentForUser(
  userId: string,
  documentId: string,
  update: (markdown: string) => string,
): Promise<{ changed: boolean }> {
  const parsed = z.string().uuid().safeParse(documentId);
  if (!parsed.success || !(await getDocumentAccess(userId, parsed.data)).canEdit) {
    throw new Error("Document not found or you do not have access.");
  }

  let changed = false;
  await withLiveDocumentText(
    userId,
    parsed.data,
    (ytext) => {
      const current = ytext.toString();
      const next = update(current);
      if (next !== current) {
        replaceYTextMinimal(ytext, next);
        changed = true;
      }
    },
    { origin: "extension", restorePoint: false },
  );
  return { changed };
}
