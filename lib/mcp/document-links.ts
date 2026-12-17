import { parseDocumentMetadata } from "@/lib/content-metadata";
import {
  parseWikiDocTarget,
  parseWikiLinkParts,
  wikiTitleKey,
} from "@/lib/wiki-links";

/** The fields link resolution needs from a document. Pure data, no server code. */
export type LinkableDocument = {
  id: string;
  title: string;
  /** `folderPath/title`, as the other MCP listings give it. */
  path: string;
  markdown: string;
  updatedAt: Date | number;
};

export type LinkedDocument = {
  id: string;
  path: string;
  summary: string | null;
};

export type OutboundLink = LinkedDocument & {
  /** True when the document is only ever embedded (`![[…]]`), never linked. */
  embed: boolean;
};

export type DocumentLinks = {
  /** Distinct documents this one links to or embeds, by first appearance. */
  outbound: OutboundLink[];
  /** Distinct documents that link to this one, newest first. */
  backlinks: LinkedDocument[];
  /** Raw targets matching no readable document, or more than one. */
  unresolved: string[];
  /** True counts, before the lists are capped. */
  total: { outbound: number; backlinks: number; unresolved: number };
};

export const DEFAULT_LINK_LIMIT = 30;

const wikiLinkPattern = /(!?)\[\[([^\]\n]+)\]\]/g;
const fencePattern = /^\s{0,3}(`{3,}|~{3,})/;
/** `https://…`, `mailto:…` and similar: never a document. */
const externalPattern = /^(?:[a-z][a-z0-9+.-]*:\/\/|mailto:|tel:)/i;

type LinkReference = { target: string; embed: boolean };

/**
 * Every wiki link and embed in `markdown` worth resolving, in order, fenced and
 * inline code skipped (as everywhere else links are read). Fragments are
 * already stripped from `target`. Asset, external, `guide:` and `public:`
 * targets are dropped: they never point at a document.
 */
function scanReferences(markdown: string): LinkReference[] {
  if (!markdown.includes("[[")) return [];

  const references: LinkReference[] = [];
  let fence: string | null = null;

  for (const raw of markdown.split("\n")) {
    const line = raw.replace(/\r$/, "");
    const opener = line.match(fencePattern)?.[1];

    if (fence) {
      if (opener && opener[0] === fence[0] && opener.length >= fence.length) {
        fence = null;
      }
      continue;
    }

    if (opener) {
      fence = opener;
      continue;
    }

    if (!line.includes("[[")) continue;

    const withoutCode = line.replace(/`[^`]*`/g, (span) =>
      " ".repeat(span.length),
    );

    for (const match of withoutCode.matchAll(wikiLinkPattern)) {
      const { target, embed } = parseWikiLinkParts(match[1], match[2]);
      if (!target) continue;
      const lower = target.toLowerCase();
      if (
        lower.startsWith("asset:") ||
        lower.startsWith("guide:") ||
        lower.startsWith("public:") ||
        externalPattern.test(target)
      ) {
        continue;
      }
      references.push({ target, embed });
    }
  }

  return references;
}

/**
 * Links this write added that name a document by its path. Tools take paths, so
 * agents write `[[Folder/Title]]` too, which links nowhere: links go by id or
 * title. Returns what to write instead, for those that match a document.
 */
export function pathLinkWarnings(
  markdown: string,
  before: string,
  documents: ReadonlyArray<{ id: string; path: string }>,
): string[] {
  const added = (text: string) =>
    new Set(scanReferences(text).map(({ target }) => target).filter((target) => target.includes("/")));
  const old = added(before);
  const key = (path: string) => path.split("/").map((part) => part.trim()).filter(Boolean).join("/").toLowerCase();

  return [...added(markdown)].flatMap((target) => {
    if (old.has(target)) return [];
    const match = documents.find((document) => key(document.path) === key(target));
    return match
      ? [`[[${target}]] links nowhere, because links do not take a path. Write [[doc:${match.id}|${match.path.split("/").at(-1)}]].`]
      : [];
  });
}

type Resolution =
  | { kind: "document"; id: string }
  | { kind: "unresolved" };

type Resolver = (target: string) => Resolution;

/**
 * Builds a resolver over `documents`. `doc:<uuid>` and bare uuids resolve by id
 * (only if that document is in the set); anything else by title or frontmatter
 * alias, case-insensitively with whitespace collapsed (`wikiTitleKey`, the
 * UI's rule). A key matching several distinct documents is ambiguous and stays
 * unresolved.
 */
function buildResolver(documents: readonly LinkableDocument[]): Resolver {
  const ids = new Set<string>();
  const byTitle = new Map<string, Set<string>>();

  const addKey = (key: string, id: string) => {
    const set = byTitle.get(key) ?? new Set<string>();
    set.add(id);
    byTitle.set(key, set);
  };

  for (const document of documents) {
    ids.add(document.id.toLowerCase());
    if (document.title.trim()) addKey(wikiTitleKey(document.title), document.id);

    if (document.markdown.startsWith("---")) {
      for (const alias of parseDocumentMetadata(document.markdown).aliases) {
        if (alias.trim()) addKey(wikiTitleKey(alias), document.id);
      }
    }
  }

  return (target) => {
    const docId = parseWikiDocTarget(target);

    if (docId) {
      return ids.has(docId) ? { kind: "document", id: docId } : { kind: "unresolved" };
    }

    const matches = byTitle.get(wikiTitleKey(target));

    if (matches && matches.size === 1) {
      return { kind: "document", id: [...matches][0].toLowerCase() };
    }

    return { kind: "unresolved" };
  };
}

function summaryOf(document: LinkableDocument): string | null {
  return document.markdown.startsWith("---")
    ? parseDocumentMetadata(document.markdown).summary
    : null;
}

function timeOf(value: Date | number): number {
  return typeof value === "number" ? value : value.getTime();
}

/**
 * The neighbourhood of `current` among `documents` (the caller's readable
 * snapshot, which is the permission boundary: nothing outside it is ever
 * named). `current` need not be in `documents`; it never lists itself.
 *
 * A link counts as ambiguous, and so lands in `unresolved` (and creates no
 * backlink), when its title or alias matches more than one readable document.
 */
export function buildDocumentLinks(
  current: LinkableDocument,
  documents: readonly LinkableDocument[],
  options: { limit?: number } = {},
): DocumentLinks {
  const limit = options.limit ?? DEFAULT_LINK_LIMIT;
  const currentId = current.id.toLowerCase();
  // `current` stands in for its own snapshot copy so its aliases are the ones given.
  const pool = [
    ...documents.filter((document) => document.id.toLowerCase() !== currentId),
    current,
  ];
  const resolve = buildResolver(pool);
  const byId = new Map(pool.map((document) => [document.id.toLowerCase(), document]));

  const outbound = new Map<string, boolean>();
  const unresolved = new Map<string, string>();

  for (const reference of scanReferences(current.markdown)) {
    const resolution = resolve(reference.target);

    if (resolution.kind === "unresolved") {
      const key = wikiTitleKey(reference.target);
      if (!unresolved.has(key)) unresolved.set(key, reference.target);
      continue;
    }

    if (resolution.id === currentId) continue;

    // Embed only while every reference to the document is an embed.
    outbound.set(
      resolution.id,
      (outbound.get(resolution.id) ?? true) && reference.embed,
    );
  }

  const backlinks: LinkableDocument[] = [];

  for (const source of documents) {
    if (source.id.toLowerCase() === currentId) continue;

    const links = scanReferences(source.markdown).some((reference) => {
      const resolution = resolve(reference.target);
      return resolution.kind === "document" && resolution.id === currentId;
    });

    if (links) backlinks.push(source);
  }

  backlinks.sort((a, b) => timeOf(b.updatedAt) - timeOf(a.updatedAt));

  const outboundItems: OutboundLink[] = [];

  for (const [id, embed] of outbound) {
    if (outboundItems.length >= limit) break;
    const document = byId.get(id);
    if (document) {
      outboundItems.push({
        id: document.id,
        path: document.path,
        summary: summaryOf(document),
        embed,
      });
    }
  }

  return {
    outbound: outboundItems,
    backlinks: backlinks.slice(0, limit).map((document) => ({
      id: document.id,
      path: document.path,
      summary: summaryOf(document),
    })),
    unresolved: [...unresolved.values()].slice(0, limit),
    total: {
      outbound: outbound.size,
      backlinks: backlinks.length,
      unresolved: unresolved.size,
    },
  };
}
