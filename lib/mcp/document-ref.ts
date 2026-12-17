/**
 * Document references in tool arguments: an id, a link as written in a note
 * (`doc:<id>`, `[[doc:<id>|Title]]`), or a path as every listing shows it
 * ("Courses/CS101/Todo"). Taking paths saves an agent the lookup call it would
 * otherwise make just to turn a name it already has into an id.
 *
 * Pure: the caller passes the documents the user can read, which is the
 * permission boundary.
 */

const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const wholeId = new RegExp(`^${uuid}$`, "i");
const linkedId = new RegExp(`^(?:\\[\\[)?doc:(${uuid})(?:[|#][^\\]]*)?(?:\\]\\])?$`, "i");

export const DOCUMENT_NOT_FOUND = "Document not found or you do not have access.";

export function isId(value: string): boolean {
  return wholeId.test(value);
}

/** The id a reference carries, or null when it is a path. */
export function idOfReference(ref: string): string | null {
  const trimmed = ref.trim();
  if (isId(trimmed)) return trimmed.toLowerCase();
  return trimmed.match(linkedId)?.[1]?.toLowerCase() ?? null;
}

function pathKey(path: string): string {
  return path
    .normalize("NFC")
    .split("/")
    .map((segment) => segment.trim())
    .filter(Boolean)
    .join("/")
    .toLowerCase();
}

/** The one document at `path`; throws a readable error for none or several. */
export function documentAtPath<D extends { id: string; path: string }>(
  documents: readonly D[],
  path: string,
): D {
  const wanted = pathKey(path);
  const matches = wanted ? documents.filter((document) => pathKey(document.path) === wanted) : [];

  if (matches.length === 1) return matches[0]!;

  if (matches.length === 0) {
    throw new Error(`${DOCUMENT_NOT_FOUND} No document has the path "${path}"; search_documents finds it by words.`);
  }

  throw new Error(
    `${matches.length} documents have the path "${path}". Use an id: ${matches
      .slice(0, 10)
      .map((document) => document.id)
      .join(", ")}`,
  );
}

/** A new document's title and folder from its path; no folder at the root. */
export function splitDocumentPath(path: string): { title: string; folder: string | undefined } {
  const segments = path.split("/").map((segment) => segment.trim()).filter(Boolean);
  const title = segments.pop();
  if (!title) throw new Error("The path needs a title at its end, e.g. 'Courses/CS101/Todo'.");
  if (title.length > 200) throw new Error("The title at the end of the path is over 200 characters.");
  return { title, folder: segments.length > 0 ? segments.join("/") : undefined };
}
