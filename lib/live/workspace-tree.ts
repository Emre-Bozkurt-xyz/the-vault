import { buildDocumentFolderPaths } from "@/lib/folder-paths";
import type {
  WorkspaceArchivedItem,
  WorkspaceDocumentItem,
  WorkspaceFolderItem,
  WorkspaceServiceItem,
  WorkspaceSharedFolderItem,
} from "@/components/workspace/workspace-types";

/**
 * The Files panel's tree, normalized (docs/29_LIVE_UPDATES_PLAN.md §2.5).
 *
 * One record per document, keyed by id, whatever relationship puts it in the
 * viewer's tree (`section`), so a document moving between lists (shared,
 * unshared, binned, restored) is a single record write. The lists the panels
 * render (`owned`, `shared`, `published`, `archived`) are derived.
 *
 * Pure and framework-free: the TanStack cache holds a {@link WorkspaceTree},
 * `lib/live/bindings/tree.ts` merges server responses into it and
 * `components/workspace/workspace-events.ts` patches it optimistically.
 */

/**
 * - `owned`: the viewer's own document;
 * - `foreign`: someone else's, filed in one of the viewer's folders;
 * - `shared`: shared with the viewer directly or through a shared folder;
 * - `archived`: in the viewer's Bin.
 */
export type WorkspaceTreeSection = "owned" | "foreign" | "shared" | "archived";

export type WorkspaceTreeDocument = {
  id: string;
  title: string;
  section: WorkspaceTreeSection;
  role: "owner" | "editor" | "viewer";
  visibility: "private" | "public";
  folderId: string | null;
  ownerId: string | null;
  ownerName: string | null;
  ownerUsername: string | null;
  viaFolderName: string | null;
  icon: string | null;
  /** Shown and sorted by (epoch ms). Local edits may move it. */
  updatedAt: number;
  /**
   * The server's `updatedAt` (epoch ms) this record was last read at: the
   * stale-response guard. A server response older than it never overwrites
   * the record; local patches never change it.
   */
  version: number;
  /** When it went to the Bin (epoch ms); only for `archived`. */
  deletedAt: number | null;
};

export type WorkspaceTree = {
  docs: Readonly<Record<string, WorkspaceTreeDocument>>;
  folders: Readonly<Record<string, WorkspaceFolderItem>>;
  sharedFolders: Readonly<Record<string, WorkspaceSharedFolderItem>>;
  /** Replaced whole, never mutated (so views may keep the reference). */
  services: WorkspaceServiceItem[];
  /** Replaced whole, never mutated. */
  pinnedDocumentIds: string[];
};

/** A date as the server rendered it (React props) or serialized it (JSON). */
type DateInput = Date | string | number;

type WithDates<T, K extends keyof T> = Omit<T, K> & { [P in K]: DateInput };

export type WorkspaceTreeDocumentInput = WithDates<WorkspaceDocumentItem, "updatedAt">;
export type WorkspaceTreeArchivedInput = Omit<WorkspaceArchivedItem, "deletedAt" | "updatedAt"> & {
  deletedAt: DateInput;
  updatedAt?: DateInput;
};
export type WorkspaceTreeServiceInput = Omit<WorkspaceServiceItem, "groups"> & {
  groups: {
    id: string;
    name: string;
    documents: WithDates<WorkspaceServiceItem["groups"][number]["documents"][number], "updatedAt">[];
  }[];
};

/** The lists `server/workspace-tree.ts` returns (`/api/workspace/items`). */
export type WorkspaceTreeListsInput = {
  owned: readonly WorkspaceTreeDocumentInput[];
  shared: readonly WorkspaceTreeDocumentInput[];
  archived: readonly WorkspaceTreeArchivedInput[];
  folders: readonly WorkspaceFolderItem[];
  sharedFolders: readonly WorkspaceSharedFolderItem[];
  services?: readonly WorkspaceTreeServiceInput[];
};

/** The whole tree (`/api/workspace/tree`, or the layout's snapshot). */
export type WorkspaceTreeSnapshotInput = WorkspaceTreeListsInput & {
  services: readonly WorkspaceTreeServiceInput[];
  pinnedDocumentIds: readonly string[];
};

export function emptyWorkspaceTree(): WorkspaceTree {
  return { docs: {}, folders: {}, sharedFolders: {}, services: [], pinnedDocumentIds: [] };
}

function toMs(value: DateInput | undefined | null): number {
  if (value === undefined || value === null) return 0;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function documentRecord(
  item: WorkspaceTreeDocumentInput,
  section: WorkspaceTreeSection,
): WorkspaceTreeDocument {
  const updatedAt = toMs(item.updatedAt);
  return {
    id: item.id,
    title: item.title,
    section,
    role: item.role ?? (section === "owned" ? "owner" : section === "foreign" ? "editor" : "viewer"),
    visibility: item.visibility ?? "private",
    folderId: item.folderId ?? null,
    ownerId: item.ownerId ?? null,
    ownerName: item.ownerName ?? null,
    ownerUsername: item.ownerUsername ?? null,
    viaFolderName: item.viaFolderName ?? null,
    icon: item.icon ?? null,
    updatedAt,
    version: updatedAt,
    deletedAt: null,
  };
}

function archivedRecord(item: WorkspaceTreeArchivedInput): WorkspaceTreeDocument {
  const deletedAt = toMs(item.deletedAt);
  // Archiving bumps `updatedAt`; an older server without it falls back to the
  // Bin time, which is never earlier than the last live version.
  const updatedAt = item.updatedAt === undefined ? deletedAt : toMs(item.updatedAt);
  return {
    id: item.id,
    title: item.title,
    section: "archived",
    role: "owner",
    visibility: "private",
    folderId: null,
    ownerId: null,
    ownerName: null,
    ownerUsername: null,
    viaFolderName: null,
    icon: null,
    updatedAt,
    version: updatedAt,
    deletedAt,
  };
}

/**
 * The document records a response holds. A document reachable two ways (filed
 * in my folder and also shared with me) is one record; the first relationship
 * wins in the order owned, foreign, shared.
 */
export function documentRecordsFromLists(lists: WorkspaceTreeListsInput): WorkspaceTreeDocument[] {
  const byId = new Map<string, WorkspaceTreeDocument>();
  const add = (record: WorkspaceTreeDocument) => {
    if (!byId.has(record.id)) byId.set(record.id, record);
  };
  for (const item of lists.owned) if (item.role !== "editor" && item.role !== "viewer") add(documentRecord(item, "owned"));
  for (const item of lists.owned) if (item.role === "editor" || item.role === "viewer") add(documentRecord(item, "foreign"));
  for (const item of lists.shared) add(documentRecord(item, "shared"));
  for (const item of lists.archived) add(archivedRecord(item));
  return [...byId.values()];
}

function normalizeServices(services: readonly WorkspaceTreeServiceInput[]): WorkspaceServiceItem[] {
  return services.map((service) => ({
    ...service,
    groups: service.groups.map((group) => ({
      ...group,
      documents: group.documents.map((document) => ({
        ...document,
        updatedAt: new Date(toMs(document.updatedAt)),
      })),
    })),
  }));
}

function byId<T extends { id: string }>(items: readonly T[]): Record<string, T> {
  const record: Record<string, T> = {};
  for (const item of items) record[item.id] = item;
  return record;
}

export function normalizeWorkspaceTree(snapshot: WorkspaceTreeSnapshotInput): WorkspaceTree {
  return {
    docs: byId(documentRecordsFromLists(snapshot)),
    folders: byId(snapshot.folders),
    sharedFolders: byId(snapshot.sharedFolders),
    services: normalizeServices(snapshot.services),
    pinnedDocumentIds: [...snapshot.pinnedDocumentIds],
  };
}

/** Whether `incoming` may overwrite `current`: never with an older read. */
function isNotOlder(incoming: WorkspaceTreeDocument, current: WorkspaceTreeDocument | undefined) {
  return !current || incoming.version >= current.version;
}

function sameRecord(a: WorkspaceTreeDocument, b: WorkspaceTreeDocument) {
  return (
    a.title === b.title &&
    a.section === b.section &&
    a.role === b.role &&
    a.visibility === b.visibility &&
    a.folderId === b.folderId &&
    a.ownerId === b.ownerId &&
    a.ownerName === b.ownerName &&
    a.ownerUsername === b.ownerUsername &&
    a.viaFolderName === b.viaFolderName &&
    a.icon === b.icon &&
    a.updatedAt === b.updatedAt &&
    a.version === b.version &&
    a.deletedAt === b.deletedAt
  );
}

function sameShallow(a: object, b: object) {
  const aEntries = Object.entries(a);
  if (aEntries.length !== Object.keys(b).length) return false;
  return aEntries.every(([key, value]) => (b as Record<string, unknown>)[key] === value);
}

/**
 * Upserts one record, honouring the stale-response guard. Returns `tree`
 * itself when nothing changes, so views do not re-render for an echo.
 */
export function upsertWorkspaceTreeDocument(
  tree: WorkspaceTree,
  record: WorkspaceTreeDocument,
): WorkspaceTree {
  const current = tree.docs[record.id];
  if (!isNotOlder(record, current) || (current && sameRecord(current, record))) return tree;
  return { ...tree, docs: { ...tree.docs, [record.id]: record } };
}

export function removeWorkspaceTreeDocument(tree: WorkspaceTree, id: string): WorkspaceTree {
  if (!(id in tree.docs)) return tree;
  const docs = { ...tree.docs };
  delete docs[id];
  return { ...tree, docs };
}

/**
 * Replaces the tree with a whole fresh one (a resync), except that a record
 * the cache already holds at a newer version keeps its newer self.
 */
export function replaceWorkspaceTree(
  current: WorkspaceTree | undefined,
  next: WorkspaceTree,
): WorkspaceTree {
  if (!current) return next;
  const docs: Record<string, WorkspaceTreeDocument> = {};
  for (const record of Object.values(next.docs)) {
    const existing = current.docs[record.id];
    docs[record.id] =
      existing && (!isNotOlder(record, existing) || sameRecord(existing, record)) ? existing : record;
  }
  return {
    docs: sameShallow(docs, current.docs) ? current.docs : docs,
    folders: replaceFolders(current.folders, next.folders),
    sharedFolders: replaceFolders(current.sharedFolders, next.sharedFolders),
    services: sameServices(current.services, next.services) ? current.services : next.services,
    pinnedDocumentIds: sameList(current.pinnedDocumentIds, next.pinnedDocumentIds)
      ? current.pinnedDocumentIds
      : next.pinnedDocumentIds,
  };
}

function sameServices(a: readonly WorkspaceServiceItem[], b: readonly WorkspaceServiceItem[]) {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

function sameList(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/** Whether a folder read may overwrite the one held: never an older read. */
function isFolderNotOlder(incoming: { version?: number }, current: { version?: number } | undefined) {
  return !current || (incoming.version ?? 0) >= (current.version ?? 0);
}

/**
 * A whole fresh folder list over the held one: folders not in it are gone,
 * and one held at a newer version (a rename fetched after this snapshot was
 * rendered) keeps its newer self. Returns `current` when nothing changed.
 */
function replaceFolders<T extends { id: string; version?: number }>(
  current: Readonly<Record<string, T>>,
  next: Readonly<Record<string, T>>,
): Readonly<Record<string, T>> {
  const merged: Record<string, T> = {};
  for (const folder of Object.values(next)) {
    const existing = current[folder.id];
    merged[folder.id] =
      existing && (!isFolderNotOlder(folder, existing) || sameShallow(existing, folder)) ? existing : folder;
  }
  return sameFolders(current, merged) ? current : merged;
}

function sameFolders<T extends object>(
  a: Readonly<Record<string, T>>,
  b: Readonly<Record<string, T>>,
) {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => b[key] !== undefined && sameShallow(a[key], b[key]));
}

export type WorkspaceTreeRequest = {
  documentIds: readonly string[];
  folderIds: readonly string[];
};

/**
 * Merges an `/api/workspace/items` response for `requested`: every item that
 * came back is upserted (guarded), every requested one that did not is
 * removed — the server's permission check decided the viewer no longer sees
 * it. Services, when present, replace the Services section.
 */
export function mergeWorkspaceTreeItems(
  tree: WorkspaceTree,
  requested: WorkspaceTreeRequest,
  response: WorkspaceTreeListsInput,
): WorkspaceTree {
  let next = tree;
  const returned = documentRecordsFromLists(response);
  const returnedIds = new Set(returned.map((record) => record.id));

  for (const record of returned) next = upsertWorkspaceTreeDocument(next, record);
  for (const id of requested.documentIds) {
    if (!returnedIds.has(id)) next = removeWorkspaceTreeDocument(next, id);
  }

  next = mergeFolderRecords(next, "folders", requested.folderIds, response.folders);
  next = mergeFolderRecords(next, "sharedFolders", requested.folderIds, response.sharedFolders);

  if (response.services) {
    const services = normalizeServices(response.services);
    if (!sameServices(next.services, services)) next = { ...next, services };
  }
  return next;
}

function mergeFolderRecords<K extends "folders" | "sharedFolders">(
  tree: WorkspaceTree,
  key: K,
  requested: readonly string[],
  returned: readonly WorkspaceTree[K][string][],
): WorkspaceTree {
  const current = tree[key] as Readonly<Record<string, WorkspaceTree[K][string]>>;
  let changed = false;
  const next: Record<string, WorkspaceTree[K][string]> = { ...current };
  const returnedIds = new Set<string>();

  for (const folder of returned) {
    returnedIds.add(folder.id);
    const existing = current[folder.id];
    if (!isFolderNotOlder(folder, existing)) continue;
    if (!existing || !sameShallow(existing, folder)) {
      next[folder.id] = folder;
      changed = true;
    }
  }
  for (const id of requested) {
    if (!returnedIds.has(id) && id in next) {
      delete next[id];
      changed = true;
    }
  }

  return changed ? { ...tree, [key]: next } : tree;
}

/**
 * A local, optimistic change to one document (`dispatchWorkspaceDocumentChanged`):
 * a title typed in the editor, a rename in the Files panel, a document this
 * tab just created or opened. Any field left out keeps its value.
 */
export type WorkspaceTreeDocumentPatch = {
  id: string;
  title?: string;
  updatedAt?: DateInput;
  visibility?: "private" | "public";
  role?: "owner" | "editor" | "viewer";
  folderId?: string | null;
  icon?: string | null;
};

/**
 * Applies a local patch. A patch carrying an `updatedAt` older than the
 * server version already held is stale (a cached page re-announcing itself)
 * and is ignored. An unknown id becomes a new record: the viewer's own unless
 * the patch says it is shared with them.
 */
export function patchWorkspaceTreeDocument(
  tree: WorkspaceTree,
  patch: WorkspaceTreeDocumentPatch,
): WorkspaceTree {
  const current = tree.docs[patch.id];
  const patchedAt = patch.updatedAt === undefined ? undefined : toMs(patch.updatedAt);

  if (!current) {
    const section: WorkspaceTreeSection =
      patch.role === "editor" || patch.role === "viewer" ? "shared" : "owned";
    const updatedAt = patchedAt ?? Date.now();
    return {
      ...tree,
      docs: {
        ...tree.docs,
        [patch.id]: {
          id: patch.id,
          title: patch.title?.trim() || "Untitled document",
          section,
          role: patch.role ?? "owner",
          visibility: patch.visibility ?? "private",
          folderId: patch.folderId ?? null,
          ownerId: null,
          ownerName: null,
          ownerUsername: null,
          viaFolderName: null,
          icon: patch.icon ?? null,
          updatedAt,
          // Unknown to the server's guard: any server read supersedes it.
          version: 0,
          deletedAt: null,
        },
      },
    };
  }

  if (patchedAt !== undefined && patchedAt < current.version) return tree;

  const next: WorkspaceTreeDocument = {
    ...current,
    title: patch.title ?? current.title,
    updatedAt: patchedAt ?? current.updatedAt,
    visibility: patch.visibility ?? current.visibility,
    role: patch.role ?? current.role,
    folderId: patch.folderId !== undefined ? patch.folderId : current.folderId,
    icon: patch.icon !== undefined ? patch.icon : current.icon,
  };
  return sameRecord(current, next) ? tree : { ...tree, docs: { ...tree.docs, [patch.id]: next } };
}

/**
 * A local removal (`dispatchWorkspaceDocumentRemoved`): the document leaves
 * the tree, and the viewer's own goes to their Bin until the server confirms.
 */
export function removeWorkspaceTreeDocumentLocally(
  tree: WorkspaceTree,
  id: string,
  now = Date.now(),
): WorkspaceTree {
  const current = tree.docs[id];
  if (!current) return tree;
  if (current.section !== "owned") return removeWorkspaceTreeDocument(tree, id);
  return {
    ...tree,
    docs: { ...tree.docs, [id]: { ...current, section: "archived", deletedAt: now } },
  };
}

/** The lists the workspace panels render, derived from the records. */
export type WorkspaceTreeLists = {
  owned: WorkspaceDocumentItem[];
  shared: WorkspaceDocumentItem[];
  published: WorkspaceDocumentItem[];
  archived: WorkspaceArchivedItem[];
  folders: WorkspaceFolderItem[];
  sharedFolders: WorkspaceSharedFolderItem[];
  services: WorkspaceServiceItem[];
  pinnedDocumentIds: string[];
};

// Derived items are memoized per record object, so an unchanged record keeps
// the same item (and rows stay memoized) when another record changes.
const documentItems = new WeakMap<WorkspaceTreeDocument, WorkspaceDocumentItem>();
const archivedItems = new WeakMap<WorkspaceTreeDocument, WorkspaceArchivedItem>();

function toDocumentItem(record: WorkspaceTreeDocument): WorkspaceDocumentItem {
  let item = documentItems.get(record);
  if (!item) {
    item = {
      id: record.id,
      title: record.title,
      href: `/docs/${record.id}`,
      updatedAt: new Date(record.updatedAt),
      visibility: record.visibility,
      role: record.role,
      folderId: record.folderId,
      icon: record.icon,
      ...(record.section === "shared"
        ? {
            ownerId: record.ownerId,
            ownerName: record.ownerName,
            ownerUsername: record.ownerUsername,
            viaFolderName: record.viaFolderName,
          }
        : {}),
    };
    documentItems.set(record, item);
  }
  return item;
}

function toArchivedItem(record: WorkspaceTreeDocument): WorkspaceArchivedItem {
  let item = archivedItems.get(record);
  if (!item) {
    item = {
      id: record.id,
      title: record.title,
      deletedAt: new Date(record.deletedAt ?? record.updatedAt),
      updatedAt: new Date(record.version || record.updatedAt),
    };
    archivedItems.set(record, item);
  }
  return item;
}

const newestFirst = (a: WorkspaceTreeDocument, b: WorkspaceTreeDocument) => b.updatedAt - a.updatedAt;

type DocumentLists = Pick<WorkspaceTreeLists, "owned" | "shared" | "published" | "archived">;

// Each derived list is memoized on the record map it comes from: a title typed
// in the editor rebuilds the document lists, never the folder lists.
const documentListCache = new WeakMap<object, DocumentLists>();
const folderListCache = new WeakMap<object, WorkspaceFolderItem[]>();
const sharedFolderListCache = new WeakMap<object, WorkspaceSharedFolderItem[]>();

function deriveDocumentLists(docs: WorkspaceTree["docs"]): DocumentLists {
  const cached = documentListCache.get(docs);
  if (cached) return cached;

  const owned: WorkspaceTreeDocument[] = [];
  const shared: WorkspaceTreeDocument[] = [];
  const archived: WorkspaceTreeDocument[] = [];

  for (const record of Object.values(docs)) {
    if (record.section === "owned" || record.section === "foreign") owned.push(record);
    else if (record.section === "shared") shared.push(record);
    else archived.push(record);
  }

  owned.sort(newestFirst);
  shared.sort(newestFirst);
  archived.sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0));

  const lists: DocumentLists = {
    owned: owned.map(toDocumentItem),
    shared: shared.map(toDocumentItem),
    published: owned
      .filter((record) => record.section === "owned" && record.visibility === "public")
      .map(toDocumentItem),
    archived: archived.map(toArchivedItem),
  };
  documentListCache.set(docs, lists);
  return lists;
}

function deriveFolderList(folders: WorkspaceTree["folders"]): WorkspaceFolderItem[] {
  let list = folderListCache.get(folders);
  if (!list) {
    list = Object.values(folders).sort(
      (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
    );
    folderListCache.set(folders, list);
  }
  return list;
}

function deriveSharedFolderList(folders: WorkspaceTree["sharedFolders"]): WorkspaceSharedFolderItem[] {
  let list = sharedFolderListCache.get(folders);
  if (!list) {
    list = Object.values(folders);
    sharedFolderListCache.set(folders, list);
  }
  return list;
}

export function deriveWorkspaceTreeLists(tree: WorkspaceTree): WorkspaceTreeLists {
  return {
    ...deriveDocumentLists(tree.docs),
    folders: deriveFolderList(tree.folders),
    sharedFolders: deriveSharedFolderList(tree.sharedFolders),
    services: tree.services,
    pinnedDocumentIds: tree.pinnedDocumentIds,
  };
}

/** The open documents' folder paths (`href -> "Parent/Child"`), for tab hints. */
export function deriveDocumentFolderPaths(
  lists: Pick<WorkspaceTreeLists, "folders" | "sharedFolders" | "owned" | "shared">,
): Map<string, string> {
  return buildDocumentFolderPaths(
    [...lists.folders, ...lists.sharedFolders],
    [...lists.owned, ...lists.shared],
  );
}

/** Each document's page icon by href, for tabs. */
/** Query-free document href -> title, for background tabs in the tab strip. */
export function deriveDocumentTitles(
  lists: Pick<WorkspaceTreeLists, "owned" | "shared">,
): Map<string, string> {
  const titles = new Map<string, string>();
  for (const doc of [...lists.owned, ...lists.shared]) {
    if (doc.title) titles.set(doc.href.split("?")[0] ?? doc.href, doc.title);
  }
  return titles;
}

export function deriveDocumentIcons(
  lists: Pick<WorkspaceTreeLists, "owned" | "shared">,
): Map<string, string> {
  const icons = new Map<string, string>();
  for (const doc of [...lists.owned, ...lists.shared]) {
    if (doc.icon) icons.set(doc.href.split("?")[0] ?? doc.href, doc.icon);
  }
  return icons;
}
