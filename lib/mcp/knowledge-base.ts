/**
 * The agent knowledge base behind the `get_context` MCP tool
 * (docs/30_AGENT_KNOWLEDGE_BASE_PLAN.md): finds the caller's `.kb` folder in
 * their workspace snapshot and builds, in one response, its rules note, its
 * Index and the notes most relevant to a described task.
 *
 * Pure: it takes the snapshot's plain data (the permission boundary, so nothing
 * outside it is ever named) and no `server/` code, so vitest can load it.
 */

import { parseDocumentMetadata, readFrontmatterStrings } from "@/lib/content-metadata";
import { collectFolderSubtreeIds } from "@/lib/folder-paths";
import { buildDocumentLinks, type LinkedDocument } from "@/lib/mcp/document-links";
import {
  parseSearchQuery,
  rankDocuments,
  type SearchHit,
} from "@/lib/mcp/workspace-index";

/** The knowledge base's folder name: a root folder the caller owns, any case. */
export const KNOWLEDGE_BASE_FOLDER_NAME = ".kb";
/** Title of the note holding the rules for reading and writing it. */
export const KNOWLEDGE_BASE_RULES_TITLE = "README";
/** Title of the note listing every other note. */
export const KNOWLEDGE_BASE_INDEX_TITLE = "Index";

export const KNOWLEDGE_BASE_DEFAULTS = {
  limit: 5,
  maxLimit: 10,
  maxChars: 8000,
  maxMaxChars: 40_000,
} as const;

export const KNOWLEDGE_BASE_MISSING_HINT = `No knowledge base yet. To start one, create a root folder named "${KNOWLEDGE_BASE_FOLDER_NAME}" with a "${KNOWLEDGE_BASE_RULES_TITLE}" note (the rules for reading and writing it) and an "${KNOWLEDGE_BASE_INDEX_TITLE}" note (links to every note).`;

export type KnowledgeBaseFolder = {
  id: string;
  name: string;
  parentId: string | null;
  path: string;
  access: "owner" | "editor" | "viewer";
};

export type KnowledgeBaseDocument = {
  id: string;
  title: string;
  markdown: string;
  folderId: string | null;
  folderPath: string | null;
  path: string;
  source: "owned" | "shared" | "in_your_folder";
  updatedAt: Date | number;
};

export type KnowledgeBaseSnapshot = {
  folders: readonly KnowledgeBaseFolder[];
  /** Newest first, as `loadWorkspaceSnapshot` returns them. */
  documents: readonly KnowledgeBaseDocument[];
};

export type KnowledgeBaseOptions = {
  /** What the agent is about to do; ranks the notes. None: rules and index only. */
  task?: string;
  /** Default true. */
  includeRules?: boolean;
  /** Relevant notes to return (default 5, at most 10). */
  limit?: number;
  /** Character budget for relevant notes' bodies (default 8000). */
  maxChars?: number;
  /** Tags per document id (with folder-inherited ones); defaults to frontmatter. */
  tags?: ReadonlyMap<string, readonly string[]>;
};

export type KnowledgeBaseNote = { id: string; path: string; markdown: string };

export type RelevantNote = {
  id: string;
  path: string;
  summary: string | null;
  type?: string;
  status?: string;
  updated?: string;
  matchedTerms: string[];
  missedTerms: string[];
  hits: SearchHit[];
  links: LinkedDocument[];
  /** The whole note, when it fit the remaining budget. */
  markdown?: string;
  /** Set when the body did not fit: its length, to fetch with read_document. */
  omitted?: { chars: number };
};

export type KnowledgeBaseContext =
  | { knowledgeBase: null; hint: string }
  | {
      knowledgeBase: { folderId: string; path: string; noteCount: number };
      /** Absent when `includeRules` is false; null when there is no README. */
      rules?: KnowledgeBaseNote | null;
      /** Null when there is no Index note. */
      index: KnowledgeBaseNote | null;
      /** Present only when a task with searchable words was given. */
      relevant?: RelevantNote[];
      /** Explains left-out bodies or an empty result. */
      note?: string;
    };

type FoundKnowledgeBase<D extends KnowledgeBaseDocument> = {
  folder: KnowledgeBaseFolder;
  documents: D[];
};

function nameKey(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * The caller's knowledge base: the first root-level folder named `.kb` that
 * they own (a shared one is someone else's), with every document in it or
 * beneath it. Null when there is none.
 */
export function findKnowledgeBase<D extends KnowledgeBaseDocument>(snapshot: {
  folders: readonly KnowledgeBaseFolder[];
  documents: readonly D[];
}): FoundKnowledgeBase<D> | null {
  const folder = snapshot.folders.find(
    (entry) =>
      entry.parentId === null &&
      entry.access === "owner" &&
      nameKey(entry.name) === KNOWLEDGE_BASE_FOLDER_NAME,
  );

  if (!folder) return null;

  const folderIds = new Set(collectFolderSubtreeIds([...snapshot.folders], folder.id));

  return {
    folder,
    documents: snapshot.documents.filter(
      (document) => document.folderId !== null && folderIds.has(document.folderId),
    ),
  };
}

/** The note titled `title` directly in the folder; the user's own wins, then the newest. */
function findTopNote(
  documents: readonly KnowledgeBaseDocument[],
  folderId: string,
  title: string,
): KnowledgeBaseDocument | null {
  const candidates = documents.filter(
    (document) =>
      document.folderId === folderId && nameKey(document.title) === nameKey(title),
  );

  return candidates.find((document) => document.source === "owned") ?? candidates[0] ?? null;
}

function toNote(document: KnowledgeBaseDocument | null): KnowledgeBaseNote | null {
  return document
    ? { id: document.id, path: document.path, markdown: document.markdown }
    : null;
}

function clamp(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

/**
 * Builds the `get_context` response, ordered relevant notes, Index, rules.
 * Rules and Index are returned whole and do not count against `maxChars`; the budget covers relevant notes' bodies,
 * which are packed whole in rank order: a note that does not fit is listed
 * without its body (`omitted`) and later, smaller notes may still fit.
 */
export function buildKnowledgeBaseContext(
  snapshot: KnowledgeBaseSnapshot,
  options: KnowledgeBaseOptions = {},
): KnowledgeBaseContext {
  const found = findKnowledgeBase(snapshot);

  if (!found) {
    return { knowledgeBase: null, hint: KNOWLEDGE_BASE_MISSING_HINT };
  }

  const { folder, documents } = found;
  const rules = findTopNote(documents, folder.id, KNOWLEDGE_BASE_RULES_TITLE);
  const index = findTopNote(documents, folder.id, KNOWLEDGE_BASE_INDEX_TITLE);
  const includeRules = options.includeRules ?? true;

  const knowledgeBase = {
    folderId: folder.id,
    path: folder.path,
    noteCount: documents.length,
  };
  // Key order is the order an agent reads: what answers the task first, the
  // rules last, so a client that cuts a long result drops the least urgent part.
  const orientation = {
    index: toNote(index),
    ...(includeRules ? { rules: toNote(rules) } : {}),
  };

  const query = parseSearchQuery(options.task ?? "");
  if (query.terms.length === 0) return { knowledgeBase, ...orientation };

  const limit = clamp(options.limit, KNOWLEDGE_BASE_DEFAULTS.limit, 1, KNOWLEDGE_BASE_DEFAULTS.maxLimit);
  let remaining = clamp(options.maxChars, KNOWLEDGE_BASE_DEFAULTS.maxChars, 0, KNOWLEDGE_BASE_DEFAULTS.maxMaxChars);
  const candidates = documents
    .filter((document) => document !== rules && document !== index)
    .map((document) => {
      const tags = options.tags?.get(document.id);
      return tags ? { ...document, tags } : document;
    });
  const ranked = rankDocuments(candidates, query).slice(0, limit);
  let omittedCount = 0;

  const relevant = ranked.map((match): RelevantNote => {
    const { document } = match;
    const { summary, status } = parseDocumentMetadata(document.markdown);
    const extra = readFrontmatterStrings(document.markdown, ["type", "updated"]);
    const links = buildDocumentLinks(document, snapshot.documents).outbound.map(
      ({ id, path, summary }) => ({ id, path, summary }),
    );
    const chars = document.markdown.length;
    const fits = chars <= remaining;

    if (fits) remaining -= chars;
    else omittedCount += 1;

    return {
      id: document.id,
      path: document.path,
      summary,
      ...(extra.type ? { type: extra.type } : {}),
      ...(status ? { status } : {}),
      ...(extra.updated ? { updated: extra.updated } : {}),
      matchedTerms: match.matchedTerms,
      missedTerms: match.missedTerms,
      hits: match.hits,
      links,
      ...(fits ? { markdown: document.markdown } : { omitted: { chars } }),
    };
  });

  const note =
    relevant.length === 0
      ? "No note matched the task; start from the index."
      : omittedCount > 0
        ? `${omittedCount} note${omittedCount === 1 ? "" : "s"} did not fit maxChars and came without markdown; read them with read_document.`
        : undefined;

  return {
    knowledgeBase,
    relevant,
    ...(note ? { note } : {}),
    ...orientation,
  };
}
