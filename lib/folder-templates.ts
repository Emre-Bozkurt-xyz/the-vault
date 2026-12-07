/**
 * Folder templates (docs/31_FOLDER_TEMPLATES_PLAN.md): a document titled
 * `.template` (trimmed, any case) filed in a folder is the starting point for
 * new documents made in that folder and in the folders beneath it. The nearest
 * one wins. A `.template` at the vault root is not a folder template.
 *
 * Pure, so the New document dialog (client) and the server's link-create path
 * resolve the same way: same ancestry rules as `resolveFolderAncestry`, and the
 * lowest id wins when one folder holds two.
 */

import { resolveFolderAncestry, type FolderPathNode } from "@/lib/folder-paths";

export const FOLDER_TEMPLATE_TITLE = ".template";

export type FolderTemplateDocument = {
  id: string;
  title: string;
  folderId?: string | null;
};

export type FolderTemplateMatch<
  TFolder extends FolderPathNode,
  TDocument extends FolderTemplateDocument,
> = {
  document: TDocument;
  /** The folder the template is filed in: the target folder or an ancestor. */
  folder: TFolder;
};

/** Whether a title marks a folder template: `.template`, trimmed, any case. */
export function isFolderTemplateTitle(title: string): boolean {
  return title.trim().toLowerCase() === FOLDER_TEMPLATE_TITLE;
}

/** A `.template` that is filed in a folder (one at the root applies to nothing). */
export function isFolderTemplateDocument(document: FolderTemplateDocument): boolean {
  return Boolean(document.folderId) && isFolderTemplateTitle(document.title);
}

/** Plain code-unit order, so it matches Postgres's uuid order for lowercase ids. */
function compareIds(a: { id: string }, b: { id: string }): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Every folder template that could apply to a new document in `folderId`,
 * nearest first: the folder's own, then its parent's, and so on up; within one
 * folder, lowest id first. A cycle or an ancestor missing from `folders` ends
 * the walk. The server walks this list and takes the first template the
 * creator may read.
 */
export function folderTemplateCandidates<
  TFolder extends FolderPathNode,
  TDocument extends FolderTemplateDocument,
>(
  folders: TFolder[],
  documents: readonly TDocument[],
  folderId: string | null | undefined,
): FolderTemplateMatch<TFolder, TDocument>[] {
  const chain = resolveFolderAncestry(folders, folderId);

  if (chain.length === 0) {
    return [];
  }

  const byFolder = new Map<string, TDocument[]>();

  for (const document of documents) {
    if (document.folderId && isFolderTemplateTitle(document.title)) {
      const bucket = byFolder.get(document.folderId);
      if (bucket) bucket.push(document);
      else byFolder.set(document.folderId, [document]);
    }
  }

  return chain
    .reverse()
    .flatMap((folder) =>
      [...(byFolder.get(folder.id) ?? [])]
        .sort(compareIds)
        .map((document) => ({ document, folder })),
    );
}

/** The folder template that applies to a new document in `folderId`, or null. */
export function findFolderTemplate<
  TFolder extends FolderPathNode,
  TDocument extends FolderTemplateDocument,
>(
  folders: TFolder[],
  documents: readonly TDocument[],
  folderId: string | null | undefined,
): FolderTemplateMatch<TFolder, TDocument> | null {
  return folderTemplateCandidates(folders, documents, folderId)[0] ?? null;
}
