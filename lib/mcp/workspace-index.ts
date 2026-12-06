/**
 * Pure helpers behind the MCP read tools: document paths, ranked word search
 * with line-level hits, and heading outlines with line numbers. Kept free of
 * `server/` imports so vitest can load them (see `lib/folder-paths.ts`).
 *
 * Every line number here is 1-based, matching `read_document`'s
 * `startLine`/`endLine`, so an agent can go straight from a search hit or an
 * outline entry to a ranged read.
 */

import {
  parseDocumentMetadata,
  stripDocumentFrontmatter,
} from "@/lib/content-metadata";
import { extractMarkdownHeadingOptions } from "@/lib/wiki-links";

/**
 * A document's location as an agent should see it: `Folder/Sub/Title`, or just
 * the title at the vault root or when its folder is not visible to the caller.
 */
export function documentPath(folderPath: string | null, title: string): string {
  return folderPath ? `${folderPath}/${title}` : title;
}

/**
 * Splits a search query into lowercase terms. `"quoted phrases"` stay one
 * term; everything else splits on whitespace. Empty input yields no terms.
 * Substring matching (`search_assets`) uses this; document search uses
 * {@link parseSearchQuery}.
 */
export function parseSearchTerms(query: string): string[] {
  const terms: string[] = [];
  const pattern = /"([^"]+)"|(\S+)/g;

  for (const match of query.matchAll(pattern)) {
    const term = (match[1] ?? match[2] ?? "").trim().toLowerCase();
    if (term) terms.push(term);
  }

  return [...new Set(terms)];
}

/* ------------------------------------------------------------------------- *
 * Ranked word search
 *
 * Matching rules (see the tests for examples):
 * - Text and terms are folded the same way: Unicode NFD, combining marks
 *   removed (é→e, ş→s, ö→o, İ→I), dotless ı→i, lowercased, `_`→`-`. So
 *   matching ignores case and accents, and `sozlesme` finds "Sözleşme".
 * - A "word character" is any Unicode letter or number; everything else
 *   (spaces, punctuation, `-`, `_`, `/`, `.`, `#`) separates words.
 * - A term that starts with a word character must start at a word start
 *   (`nda` does not match "calendar"). It may end inside a word, so it also
 *   matches as a prefix (`deploy` finds "deployment"), unless it has fewer
 *   than 3 letters/digits, which must match a whole word (`ai` does not match
 *   "aim"). Punctuation inside or at the edges of a term is matched literally
 *   (`ems-place.com`, `.kb`, `c#`); a term starting with punctuation needs no
 *   word start before it.
 * - A `"quoted phrase"` matches its words in order with any whitespace
 *   between them, and its last word must end at a word end (exact, no prefix).
 * - Unquoted terms lose wrapping punctuation (`partner.` → `partner`,
 *   `(draft` → `draft`), but never a leading `.` or trailing `#`/`+`. Terms
 *   with no letter or digit, and common stop words (`the`, `for`, `ve`, ...)
 *   are ignored, unless that would leave no term at all.
 *
 * Ranking: documents matching every term first, then documents matching only
 * some, each group by score. A document matching no term is not a result.
 * ------------------------------------------------------------------------- */

export type SearchableDocument = {
  title: string;
  /** Folder display path, or null at the root. */
  folderPath: string | null;
  markdown: string;
  /**
   * The document's tags, when the caller already has them (e.g. including
   * folder-inherited tags). Defaults to the frontmatter `tags`.
   */
  tags?: readonly string[];
};

export type SearchHit = { line: number; text: string };

export type SearchTerm = {
  /** The term as written, lowercased; a phrase without its quotes. */
  text: string;
  /** Came from `"double quotes"`: words in order, the last one exact. */
  phrase: boolean;
};

export type SearchQuery = {
  terms: SearchTerm[];
  /** Query words dropped as stop words or punctuation-only, as written. */
  ignoredTerms: string[];
};

/** Where in a document a term was found, strongest first. */
export type SearchField =
  | "title"
  | "aliases"
  | "summary"
  | "tags"
  | "folder"
  | "headings"
  | "body";

export type TermMatch = {
  term: string;
  /** Fields the term was found in, in {@link SearchField} order. */
  fields: SearchField[];
};

export type DocumentMatch = {
  score: number;
  /** Every query term matched. */
  complete: boolean;
  matchedTerms: string[];
  missedTerms: string[];
  /** One entry per matched term, in query order. */
  termMatches: TermMatch[];
  /** Up to `maxHits` lines holding a matched term, in document order. */
  hits: SearchHit[];
};

export type RankedDocument<T extends SearchableDocument> = DocumentMatch & {
  document: T;
};

export type RankOptions = {
  /** Hit lines per document (default 3). */
  maxHits?: number;
};

const wordCharClass = "[\\p{L}\\p{N}]";
const startsWithWordChar = /^[\p{L}\p{N}]/u;
const endsWithWordChar = /[\p{L}\p{N}]$/u;
const hasWordChar = /[\p{L}\p{N}]/u;
const minPrefixLength = 3;

/**
 * Folds text for matching: accents and case dropped, Turkish dotless ı and
 * dotted İ both become i, `_` becomes `-`. Applied to both terms and text.
 */
export function foldSearchText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/ı/g, "i")
    .replace(/_/g, "-");
}

/** Common words that would match nearly every note; compared folded. */
const stopWords = new Set([
  // English
  "a", "about", "after", "all", "also", "an", "and", "any", "are", "as", "at",
  "be", "been", "but", "by", "can", "could", "did", "do", "does", "for",
  "from", "had", "has", "have", "how", "i", "if", "in", "into", "is", "it",
  "its", "me", "my", "of", "on", "or", "our", "should", "so", "than", "that",
  "the", "their", "them", "then", "there", "these", "they", "this", "those",
  "to", "was", "we", "were", "what", "when", "where", "which", "who", "why",
  "will", "with", "would", "you", "your",
  // Turkish (folded)
  "bir", "bu", "da", "de", "icin", "ile", "ki", "mi", "ve",
]);

const leadingTrim = /^[("'`[{<*¿¡]+/u;
const trailingTrim = /[)"'`\]}>*.,;:!?]+$/u;

/**
 * Parses a query (a few search words or a free-text task description) into
 * terms for {@link rankDocuments}. `"quoted phrases"` stay one term.
 */
export function parseSearchQuery(query: string): SearchQuery {
  const candidates: { term: SearchTerm; stop: boolean }[] = [];
  const ignoredTerms: string[] = [];
  const seen = new Set<string>();

  for (const match of query.matchAll(/"([^"]*)"|(\S+)/g)) {
    const phrase = match[1] !== undefined;
    const raw = phrase
      ? (match[1] ?? "").replace(/\s+/g, " ").trim()
      : (match[2] ?? "").replace(leadingTrim, "").replace(trailingTrim, "");

    if (!raw || !hasWordChar.test(raw)) {
      const written = (match[0] ?? "").trim();
      if (written && written !== '""') ignoredTerms.push(written);
      continue;
    }

    const folded = foldSearchText(raw);
    const key = `${phrase ? "p" : "w"}:${folded}`;
    if (seen.has(key)) continue;
    seen.add(key);

    candidates.push({
      term: { text: raw.toLowerCase(), phrase },
      stop: !phrase && stopWords.has(folded),
    });
  }

  const keep = candidates.some((candidate) => !candidate.stop)
    ? candidates.filter((candidate) => !candidate.stop)
    : candidates;

  for (const candidate of candidates) {
    if (!keep.includes(candidate)) ignoredTerms.push(candidate.term.text);
  }

  return { terms: keep.map((candidate) => candidate.term), ignoredTerms };
}

type CompiledTerm = {
  term: SearchTerm;
  folded: string;
  /** Global, for counting; group 1 is set when the match ends inside a word. */
  pattern: RegExp;
  /** Same, non-global, for finding the first match in one line. */
  first: RegExp;
};

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function compileTerm(term: SearchTerm): CompiledTerm {
  const folded = foldSearchText(term.text);
  const words = folded.split(/\s+/).filter(Boolean);
  const coreLength = Array.from(folded.replace(/[^\p{L}\p{N}]/gu, "")).length;
  const exactEnd = term.phrase || coreLength < minPrefixLength;
  const start = startsWithWordChar.test(folded) ? `(?<!${wordCharClass})` : "";
  const end = endsWithWordChar.test(folded)
    ? exactEnd
      ? `(?!${wordCharClass})`
      : `(?=(${wordCharClass})?)`
    : "";
  const source = `${start}${words.map(escapeRegExp).join("\\s+")}${end}`;

  return {
    term,
    folded,
    pattern: new RegExp(source, "gu"),
    first: new RegExp(source, "u"),
  };
}

function compileQuery(
  query: string | SearchQuery | readonly SearchTerm[],
): CompiledTerm[] {
  const terms =
    typeof query === "string"
      ? parseSearchQuery(query).terms
      : "terms" in query
        ? query.terms
        : query;
  return terms.map(compileTerm);
}

/** Field weights: title highest, then aliases/summary, tags, folder, headings. */
const fieldWeights: Record<Exclude<SearchField, "body">, number> = {
  title: 12,
  aliases: 8,
  summary: 8,
  tags: 6,
  folder: 5,
  headings: 2.5,
};
const fieldOrder: SearchField[] = [
  "title",
  "aliases",
  "summary",
  "tags",
  "folder",
  "headings",
  "body",
];
/** A field matched only as a word prefix counts this much of an exact word. */
const prefixFactor = 0.8;
/** A term equal to the whole title gets this on top. */
const exactTitleBonus = 4;
const maxBodyCount = 20;

type FoldedFields = Record<SearchField, string>;

function foldFields(document: SearchableDocument): FoldedFields {
  const metadata = parseDocumentMetadata(document.markdown);
  const body = stripDocumentFrontmatter(document.markdown);

  return {
    title: foldSearchText(document.title),
    aliases: foldSearchText(metadata.aliases.join("\n")),
    summary: foldSearchText(metadata.summary ?? ""),
    tags: foldSearchText((document.tags ?? metadata.tags).join(" ")),
    folder: foldSearchText(document.folderPath ?? ""),
    headings: foldSearchText(
      extractMarkdownHeadingOptions(body)
        .map((heading) => heading.text)
        .join("\n"),
    ),
    body: foldSearchText(body),
  };
}

/** Occurrences of a term in a field (capped), and whether any is a whole word. */
function countField(
  compiled: CompiledTerm,
  text: string,
  cap: number,
): { count: number; exact: boolean } {
  let count = 0;
  let exact = false;

  if (!text) return { count, exact };

  for (const match of text.matchAll(compiled.pattern)) {
    count += 1;
    if (match[1] === undefined) exact = true;
    if (count >= cap) break;
  }

  return { count, exact };
}

type TermScore = { fields: SearchField[]; score: number };

/** A term's unweighted score in one document, or null when it is absent. */
function scoreTerm(compiled: CompiledTerm, fields: FoldedFields): TermScore | null {
  const found: SearchField[] = [];
  let score = 0;

  for (const field of fieldOrder) {
    const cap = field === "body" ? maxBodyCount : 1;
    const { count, exact } = countField(compiled, fields[field], cap);
    if (count === 0) continue;

    found.push(field);
    const factor = exact ? 1 : prefixFactor;
    // Body counts 1 for the first occurrence, up to 2 for repeats, so it
    // stays below a single heading hit and one long note cannot drown out a
    // precise title match.
    score +=
      field === "body"
        ? (1 + 0.25 * Math.min(count - 1, 4)) * factor
        : fieldWeights[field] * factor;
  }

  if (found.length === 0) return null;
  if (fields.title.trim() === compiled.folded) score += exactTitleBonus;

  return { fields: found, score };
}

const hitLineLength = 200;

function clipLine(line: string, compiled: CompiledTerm | undefined): string {
  const collapsed = line.replace(/\s+/g, " ").trim();

  if (collapsed.length <= hitLineLength) {
    return collapsed;
  }

  // Centre the clip on the first term occurrence so the hit stays visible.
  // Folding keeps lengths for precomposed text, so the offset carries over.
  const at = compiled
    ? (foldSearchText(collapsed).match(compiled.first)?.index ?? -1)
    : -1;
  const start = Math.max(0, Math.min(at - 60, collapsed.length - hitLineLength));
  const clipped = collapsed.slice(start, start + hitLineLength);

  return `${start > 0 ? "…" : ""}${clipped}${start + hitLineLength < collapsed.length ? "…" : ""}`;
}

/**
 * Picks hit lines: greedily the line that shows the most not-yet-shown terms
 * (ties: more terms, then earlier), so a partial or multi-term match shows
 * each matched term where it can. Returned in document order.
 */
function findHits(
  markdown: string,
  matched: CompiledTerm[],
  maxHits: number,
): SearchHit[] {
  if (matched.length === 0 || maxHits <= 0) return [];

  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const candidates: { index: number; terms: number[] }[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const folded = foldSearchText(lines[index]!);
    const terms: number[] = [];

    matched.forEach((compiled, termIndex) => {
      if (compiled.first.test(folded)) terms.push(termIndex);
    });

    if (terms.length > 0) candidates.push({ index, terms });
  }

  const shown = new Set<number>();
  const picked: { index: number; terms: number[] }[] = [];

  while (picked.length < maxHits && candidates.length > 0) {
    let best = 0;
    let bestNew = -1;

    candidates.forEach((candidate, position) => {
      const fresh = candidate.terms.filter((term) => !shown.has(term)).length;
      const current = candidates[best]!;
      if (
        fresh > bestNew ||
        (fresh === bestNew && candidate.terms.length > current.terms.length)
      ) {
        best = position;
        bestNew = fresh;
      }
    });

    const [chosen] = candidates.splice(best, 1);
    picked.push(chosen!);
    for (const term of chosen!.terms) shown.add(term);
  }

  return picked
    .sort((a, b) => a.index - b.index)
    .map(({ index, terms }) => ({
      line: index + 1,
      text: clipLine(lines[index]!, matched[terms[0]!]),
    }));
}

function scoreTerms(
  document: SearchableDocument,
  compiled: CompiledTerm[],
): (TermScore | null)[] {
  const fields = foldFields(document);
  return compiled.map((term) => scoreTerm(term, fields));
}

function buildMatch(
  document: SearchableDocument,
  compiled: CompiledTerm[],
  termScores: (TermScore | null)[],
  weights: number[],
  maxHits: number,
): DocumentMatch {
  const matched: CompiledTerm[] = [];
  const termMatches: TermMatch[] = [];
  const missedTerms: string[] = [];
  let score = 0;

  compiled.forEach((term, index) => {
    const termScore = termScores[index];
    if (termScore) {
      matched.push(term);
      termMatches.push({ term: term.term.text, fields: termScore.fields });
      score += termScore.score * weights[index]!;
    } else {
      missedTerms.push(term.term.text);
    }
  });

  return {
    score,
    complete: missedTerms.length === 0,
    matchedTerms: termMatches.map((entry) => entry.term),
    missedTerms,
    termMatches,
    hits: findHits(document.markdown, matched, maxHits),
  };
}

/**
 * Scores one document against a query, without corpus statistics. Returns
 * null when the query has terms and the document matches none of them; with
 * no terms, every document matches with score 0 and no hits.
 */
export function scoreDocument(
  document: SearchableDocument,
  query: string | SearchQuery | readonly SearchTerm[],
  options: RankOptions = {},
): DocumentMatch | null {
  const compiled = compileQuery(query);
  const termScores = scoreTerms(document, compiled);

  if (compiled.length > 0 && termScores.every((score) => score === null)) {
    return null;
  }

  return buildMatch(
    document,
    compiled,
    termScores,
    compiled.map(() => 1),
    options.maxHits ?? 3,
  );
}

/**
 * Ranks documents against a query (search words or a free-text task
 * description): documents matching every term first, then those matching
 * some, each group by score; documents matching no term are left out. Each
 * term's score is weighted by its rarity across `documents` (1 + ln(N/df)),
 * so among partial matches the rarer, more specific word counts more. Ties
 * keep the input order. With no terms, every document is returned in order.
 */
export function rankDocuments<T extends SearchableDocument>(
  documents: readonly T[],
  query: string | SearchQuery | readonly SearchTerm[],
  options: RankOptions = {},
): RankedDocument<T>[] {
  const compiled = compileQuery(query);
  const maxHits = options.maxHits ?? 3;

  if (compiled.length === 0) {
    return documents.map((document) => ({
      document,
      score: 0,
      complete: true,
      matchedTerms: [],
      missedTerms: [],
      termMatches: [],
      hits: [],
    }));
  }

  const scores = documents.map((document) => scoreTerms(document, compiled));
  const weights = compiled.map((_, index) => {
    const frequency = scores.filter((termScores) => termScores[index] !== null).length;
    return frequency > 0 ? 1 + Math.log(documents.length / frequency) : 0;
  });

  return documents
    .flatMap((document, index) => {
      const termScores = scores[index]!;
      if (termScores.every((score) => score === null)) return [];
      return [
        { document, ...buildMatch(document, compiled, termScores, weights, maxHits) },
      ];
    })
    // Stable sort: ties keep the input order (newest first in the snapshot).
    .sort((a, b) => Number(b.complete) - Number(a.complete) || b.score - a.score);
}

/** A collapsed preview of a document's opening, frontmatter skipped. */
export function documentPreview(markdown: string, length = 200): string {
  const body = markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
  const collapsed = body.replace(/\s+/g, " ").trim();

  return collapsed.length > length ? `${collapsed.slice(0, length)}…` : collapsed;
}

export type OutlineHeading = {
  level: number;
  text: string;
  slug: string;
  /** 1-based line of the heading. */
  line: number;
};

/**
 * Heading outline with line numbers. Uses the same fence-aware heading rule as
 * `extractMarkdownHeadingOptions`, and takes text and slugs from it, so slugs
 * match the editor's heading links exactly.
 */
export function outlineWithLines(markdown: string): OutlineHeading[] {
  const headings = extractMarkdownHeadingOptions(markdown);
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const headingLines: number[] = [];
  let inFence = false;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;

    if (line.trimStart().startsWith("```")) {
      inFence = !inFence;
      continue;
    }

    if (!inFence && /^(#{1,6})\s+(.+?)\s*#*$/.test(line)) {
      headingLines.push(index + 1);
    }
  }

  return headings.map((heading, index) => ({
    ...heading,
    line: headingLines[index] ?? 0,
  }));
}

/** Number of lines in a document, counted the way the line tools count them. */
export function countLines(markdown: string): number {
  return markdown.replace(/\r\n/g, "\n").split("\n").length;
}
