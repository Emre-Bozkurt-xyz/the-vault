/**
 * The agent knowledge base behind the `get_context` MCP tool
 * (docs/30_AGENT_KNOWLEDGE_BASE_PLAN.md): finds the caller's `.kb` folder in
 * their workspace snapshot and builds, in one response, its rules note and
 * the notes most relevant to a described task, or its Index without a task.
 *
 * Pure: it takes the snapshot's plain data (the permission boundary, so nothing
 * outside it is ever named) and no `server/` code, so vitest can load it.
 */

import { parseDocumentMetadata } from "@/lib/content-metadata";
import { collectFolderSubtreeIds } from "@/lib/folder-paths";
import { buildDocumentLinks, type LinkedDocument } from "@/lib/mcp/document-links";
import { windowMarkdown } from "@/lib/mcp/markdown-window";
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

/** A relevant note with its text, whole or its first part. */
export type ShownNote = KnowledgeBaseNote & {
  /** Set when only the first part fit: where the rest starts, and its length. */
  rest?: { startLine: number; chars: number };
  /** Lines further down that match the task, when only the first part fit. */
  hits?: SearchHit[];
  /** Documents it links to whose id its text does not already give. */
  links?: LinkedDocument[];
};

/** A relevant note there was no room for. */
export type ListedNote = {
  id: string;
  path: string;
  summary: string | null;
  chars: number;
  hits: SearchHit[];
};

export type KnowledgeBaseContext =
  | { knowledgeBase: null; hint: string }
  | {
      knowledgeBase: { path: string; noteCount: number };
      /** Present only when a task with searchable words was given. */
      relevant?: ShownNote[];
      /** Relevant too, but not shown. */
      more?: ListedNote[];
      /** Paths of every other note, so the agent knows what else there is. */
      others?: string[];
      /** The Index: whole without a task or a match, else its matching lines. */
      index: KnowledgeBaseNote | { id: string; path: string; hits: SearchHit[] } | null;
      /** Absent when `includeRules` is false; null when there is no README. */
      rules?: KnowledgeBaseNote | null;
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

/** A note scoring under this share of the best one is listed, not shown. */
const RELEVANT_SHARE = 0.35;
/** No note takes more than this share of the budget while others wait. */
const LONG_NOTE_SHARE = 0.6;
/** A first part shorter than this is not worth sending. */
const MIN_PART_CHARS = 800;

/**
 * Builds the `get_context` response. `maxChars` covers the relevant notes'
 * text, spent in rank order: a note that fits is shown whole, a longer one by
 * its first part (so the best match is never the one left out), and the rest
 * are listed with their summary. Rules and Index do not count against it.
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
  const knowledgeBase = { path: folder.path, noteCount: documents.length };
  const rulesPart = (options.includeRules ?? true) ? { rules: toNote(rules) } : {};

  const query = parseSearchQuery(options.task ?? "");
  if (query.terms.length === 0) return { knowledgeBase, index: toNote(index), ...rulesPart };

  const limit = clamp(options.limit, KNOWLEDGE_BASE_DEFAULTS.limit, 1, KNOWLEDGE_BASE_DEFAULTS.maxLimit);
  const budget = clamp(options.maxChars, KNOWLEDGE_BASE_DEFAULTS.maxChars, 0, KNOWLEDGE_BASE_DEFAULTS.maxMaxChars);
  let remaining = budget;
  const withTags = (document: KnowledgeBaseDocument) => {
    const tags = options.tags?.get(document.id);
    return tags ? { ...document, tags } : document;
  };
  const notes = documents.filter((document) => document !== rules && document !== index);
  const ranked = rankDocuments(notes.map(withTags), query).slice(0, limit);
  const best = ranked[0]?.score ?? 0;
  const relevant: ShownNote[] = [];
  const more: ListedNote[] = [];

  ranked.forEach((match, rank) => {
    const { document } = match;
    const { markdown, id, path } = document;
    const worthShowing = rank === 0 || match.complete || match.score >= best * RELEVANT_SHARE;
    const isLast = rank === ranked.length - 1;
    const room = Math.floor(isLast ? remaining : Math.min(remaining, budget * LONG_NOTE_SHARE));

    if (worthShowing && (markdown.length <= remaining || room >= MIN_PART_CHARS)) {
      const part =
        markdown.length <= remaining
          ? { markdown, endLine: Infinity, rest: undefined }
          : windowMarkdown(markdown, { maxChars: room });

      // One huge line can overrun the budget, or leave only what came before it
      // (the frontmatter, say); such a note is listed instead.
      const useful = !part.rest || part.markdown.length >= Math.min(MIN_PART_CHARS, room / 2);
      if (useful && part.markdown.length <= remaining) {
        remaining -= part.markdown.length;
        const links = buildDocumentLinks(document, snapshot.documents).outbound
          .filter((link) => !part.markdown.includes(link.id))
          .map((link) => ({ id: link.id, path: link.path, summary: link.summary }));
        const hits = part.rest ? match.hits.filter((hit) => hit.line > part.endLine) : [];
        relevant.push({
          id,
          path,
          markdown: part.markdown,
          ...(part.rest ? { rest: part.rest } : {}),
          ...(hits.length > 0 ? { hits } : {}),
          ...(links.length > 0 ? { links } : {}),
        });
        return;
      }
    }

    more.push({
      id,
      path,
      summary: parseDocumentMetadata(markdown).summary,
      chars: markdown.length,
      hits: match.hits,
    });
  });

  const named = new Set([...relevant, ...more].map((note) => note.id));
  const indexHits = index ? (rankDocuments([index], query, { maxHits: 5 })[0]?.hits ?? []) : [];

  return {
    knowledgeBase,
    relevant,
    ...(more.length > 0 ? { more } : {}),
    others: notes.filter((document) => !named.has(document.id)).map((document) => document.path).sort(),
    // Nothing matched: the Index is the way in, so it comes whole.
    index: ranked.length === 0 || !index
      ? toNote(index)
      : { id: index.id, path: index.path, hits: indexHits },
    ...rulesPart,
  };
}

const hitLines = (hits: readonly SearchHit[]) => hits.map((hit) => `  ${hit.line}: ${hit.text}`);

/**
 * The response as text, notes as written rather than escaped inside JSON:
 * what answers the task first, the rules last, so a client that cuts a long
 * result drops the least urgent part.
 */
export function renderKnowledgeBaseContext(context: KnowledgeBaseContext): string {
  if (!context.knowledgeBase) return context.hint;

  const { knowledgeBase, relevant, more, others, index, rules } = context;
  const heading = (note: { id: string; path: string }, label = "") => `=== ${note.path} [${note.id}]${label}`;
  const blocks: string[] = [`Knowledge base ${knowledgeBase.path}, ${knowledgeBase.noteCount} notes.`];

  if (relevant?.length === 0) blocks.push("No note matched the task; start from the Index below.");

  for (const note of relevant ?? []) {
    blocks.push(
      [
        heading(note),
        note.markdown.trim(),
        ...(note.rest
          ? [`(first part; ${note.rest.chars.toLocaleString("en")} characters more: read_document from startLine ${note.rest.startLine}${note.hits ? ", with these lines matching" : ""})`]
          : []),
        ...hitLines(note.hits ?? []),
        ...(note.links?.length
          ? ["Links to:", ...note.links.map((link) => `- ${link.path} [${link.id}]${link.summary ? `: ${link.summary}` : ""}`)]
          : []),
      ].join("\n"),
    );
  }

  if (more?.length) {
    blocks.push(
      [
        "=== Also related (read_document for the text)",
        ...more.flatMap((note) => [
          `- ${note.path} [${note.id}]${note.summary ? `: ${note.summary}` : ""} (${note.chars.toLocaleString("en")} characters)`,
          ...hitLines(note.hits),
        ]),
      ].join("\n"),
    );
  }

  if (index) {
    if ("markdown" in index) blocks.push([heading(index), index.markdown.trim()].join("\n"));
    else {
      blocks.push(
        [heading(index, " (lists every note)"), ...(index.hits.length > 0 ? ["Matching lines:", ...hitLines(index.hits)] : [])].join("\n"),
      );
    }
  }

  if (others?.length) blocks.push(["=== Other notes", others.join("\n")].join("\n"));
  if (rules) {
    blocks.push([heading(rules, " (the rules here; pass includeRules: false once you have read them)"), rules.markdown.trim()].join("\n"));
  }

  return blocks.join("\n\n");
}
