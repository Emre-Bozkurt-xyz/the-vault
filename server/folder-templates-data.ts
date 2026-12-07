/**
 * Server-side folder template resolution (docs/31_FOLDER_TEMPLATES_PLAN.md
 * §3): the link-create path and MCP `create_document` apply the nearest
 * `.template` the creator can read, walking up through the folders the creator
 * can see. Also the folder values a template's
 * `{{folder}}` and `{{folderPath}}` macros are filled with.
 *
 * These functions take a `userId` and trust it, so this module must never get
 * a `"use server"` directive: every export of such a module is a callable
 * server action. Callers authenticate first (see `server/documents.ts`).
 */

import "server-only";

import { and, eq, ilike, inArray, isNull } from "drizzle-orm";

import { db } from "@/db";
import { documents, users } from "@/db/schema";
import { resolveFolderAncestry } from "@/lib/folder-paths";
import { FOLDER_TEMPLATE_TITLE, folderTemplateCandidates } from "@/lib/folder-templates";
import { getDocumentAccess } from "@/lib/permissions";
import {
  expandMacros,
  localTimestampOf,
  parseLocalTimestamp,
  usesFolderMacros,
  type MacroResult,
} from "@/lib/template-macros";
import { listAccessibleFoldersForUser } from "@/server/folders-data";

/** Live documents in `folderIds` whose title could be `.template`. */
async function loadTemplateDocuments(folderIds: string[]) {
  if (folderIds.length === 0) return [];
  // A broad match in SQL; `isFolderTemplateTitle` (in the resolver) decides.
  return db
    .select({ id: documents.id, title: documents.title, folderId: documents.folderId })
    .from(documents)
    .where(
      and(
        inArray(documents.folderId, folderIds),
        isNull(documents.deletedAt),
        ilike(documents.title, `%${FOLDER_TEMPLATE_TITLE}%`),
      ),
    );
}

type ResolvedFolderTemplate = { id: string; title: string; folderId: string; markdown: string };

async function readTemplateMarkdown(
  userId: string,
  candidates: { id: string; title: string; folderId: string }[],
): Promise<ResolvedFolderTemplate | null> {
  for (const candidate of candidates) {
    // A template the creator cannot read is skipped, never reported.
    if (!(await getDocumentAccess(userId, candidate.id)).canRead) continue;

    const [row] = await db
      .select({ markdown: documents.markdown })
      .from(documents)
      .where(and(eq(documents.id, candidate.id), isNull(documents.deletedAt)))
      .limit(1);

    if (row) return { ...candidate, markdown: row.markdown };
  }

  return null;
}

/**
 * The folder template a new document in `folderId` starts from: the nearest
 * `.template` that `userId` can read (`getDocumentAccess`), with its Markdown
 * unfilled. Null when none applies.
 *
 * The walk up goes through the folders the user can see (owned and shared),
 * and ends at the first one they cannot: the rule the New document dialog
 * follows with the folders it is given, so both offer the same template. A
 * template above an unseen folder never applies, even one shared directly.
 */
export async function resolveFolderTemplateForUser(
  userId: string,
  folderId: string,
): Promise<ResolvedFolderTemplate | null> {
  const chain = resolveFolderAncestry(await listAccessibleFoldersForUser(userId), folderId);
  const templates = await loadTemplateDocuments(chain.map((folder) => folder.id));
  const candidates = folderTemplateCandidates(chain, templates, folderId).map((match) => ({
    id: match.document.id,
    title: match.document.title,
    folderId: match.folder.id,
  }));

  return readTemplateMarkdown(userId, candidates);
}

/**
 * `{{folder}}` and `{{folderPath}}` for a document `userId` files in
 * `folderId`: its name and its path ("Food/Marinades"). The path is built only
 * from folders the user can see (owned and shared), never from the real
 * ancestry, so a folder shared on its own does not reveal its parents' names.
 * Both empty for a folder the user cannot see.
 */
export async function folderMacroValuesForUser(
  userId: string,
  folderId: string,
): Promise<{ folder: string; folderPath: string }> {
  const folder = (await listAccessibleFoldersForUser(userId)).find((candidate) => candidate.id === folderId);
  return folder ? { folder: folder.name, folderPath: folder.path } : { folder: "", folderPath: "" };
}

/**
 * `{{author}}` for `userId`: their nickname, else their username, else empty.
 * Never the email: it is written into document text, which may be shared.
 */
export async function authorNameForUser(userId: string): Promise<string> {
  const [row] = await db
    .select({ nickname: users.name, username: users.username })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  return row?.nickname ?? row?.username ?? "";
}

/**
 * Fills a template's macros for a document made by `userId`: `{{folder}}` and
 * `{{folderPath}}` from the folder it is filed in, as that user sees it.
 * `now` is the creator's `YYYY-MM-DDTHH:mm:ss` wall clock; `author` is
 * {@link authorNameForUser}'s value. Shared by the web actions and MCP.
 */
export async function fillFolderTemplateMacros(
  markdown: string,
  input: { userId: string; author: string; title: string; folderId: string | null; now: string },
): Promise<MacroResult> {
  const now = parseLocalTimestamp(input.now);
  if (!now) throw new Error("Invalid local timestamp.");
  const place =
    input.folderId && usesFolderMacros(markdown)
      ? await folderMacroValuesForUser(input.userId, input.folderId)
      : { folder: "", folderPath: "" };
  return expandMacros(markdown, { now, title: input.title, ...place, author: input.author });
}

/** What MCP `create_document` does with a folder's template. */
export type McpCreateBodyPlan = {
  /** The body to create the document with; undefined when none is to be set. */
  markdown: string | undefined;
  /** The template the user can read, for the result; null when none or none readable. */
  template: { id: string; path: string } | null;
  /** True when `markdown` is the filled template rather than the caller's text. */
  applied: boolean;
};

/**
 * Decides the body of an MCP-created document. With `markdown` omitted and a
 * readable folder template, the body is that template filled (`{{cursor}}`
 * dropped); with `markdown` supplied (even empty) it is kept and the template,
 * if any, is only named. A template `userId` cannot read is neither applied nor
 * named. The caller has checked the user may add to `folderId`.
 */
export async function planMcpDocumentBody(
  userId: string,
  input: { title?: string; markdown?: string; folderId: string | null; now?: string },
): Promise<McpCreateBodyPlan> {
  const template = input.folderId ? await resolveFolderTemplateForUser(userId, input.folderId) : null;

  if (!template) {
    return { markdown: input.markdown, template: null, applied: false };
  }

  const folder = (await listAccessibleFoldersForUser(userId)).find(
    (candidate) => candidate.id === template.folderId,
  );
  const named = { id: template.id, path: folder ? `${folder.path}/${template.title}` : template.title };

  if (input.markdown !== undefined) {
    return { markdown: input.markdown, template: named, applied: false };
  }

  const filled = await fillFolderTemplateMacros(template.markdown, {
    userId,
    author: await authorNameForUser(userId),
    title: (input.title?.trim() || "Untitled document").slice(0, 200),
    folderId: input.folderId,
    now: input.now ?? localTimestampOf(new Date()),
  });

  return { markdown: filled.text, template: named, applied: true };
}

/**
 * The `.template` filed directly in `folderId` that `userId` can read (lowest
 * id first), not one inherited from an ancestor: what "Edit folder template"
 * opens. Null when the folder has none.
 */
export async function findOwnFolderTemplateForUser(
  userId: string,
  folderId: string,
): Promise<{ id: string; title: string } | null> {
  const templates = await loadTemplateDocuments([folderId]);
  const candidates = folderTemplateCandidates(
    [{ id: folderId, name: "", parentId: null }],
    templates,
    folderId,
  );

  for (const { document } of candidates) {
    if ((await getDocumentAccess(userId, document.id)).canRead) {
      return { id: document.id, title: document.title };
    }
  }

  return null;
}
