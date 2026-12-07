import "server-only";

import { and, asc, count, eq, gt, gte, ilike, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";

import { z } from "zod";

import { db } from "@/db";
import { documentPermissions, documentTags, documentTaskIndex, documentTasks, documents, tags, users } from "@/db/schema";
import { createCoalescedRunner } from "@/lib/coalesce";
import { withDocumentWriteLock } from "@/lib/document-write-lock";
import { withLiveDocumentText } from "@/lib/collab-write";
import { getDocumentAccess } from "@/lib/permissions";
import { buildTaskLine, parseCapture, type CapturedTask } from "@/lib/tasks/capture";
import { findOwnedDocumentByTitleForUser } from "@/server/extension-documents";
import { isValidDayKey } from "@/lib/tasks/dates";
import { locateTaskLine, type TaskChange } from "@/lib/tasks/edit";
import type * as Y from "yjs";

import type { taskOperationSchema, taskUndoSchema } from "@/lib/tasks/change-schema";
import {
  dedentTaskBlock,
  planBlockAppend,
  planBlockRemoval,
  planTaskDocumentEdit,
  planTaskRemoval,
  planTaskRestore,
} from "@/lib/tasks/document-edit";
import type { TextEdit } from "@/lib/tasks/edit";
import { listAccessibleFoldersForUser } from "@/server/folders-data";
import { parseTasks, type TaskPriority, type TaskStatus } from "@/lib/tasks/parse";
import { createDocumentForUser } from "@/server/documents-data";
import { publishLiveEvent } from "@/server/live-events";
import { getUserExtensionSetting, upsertUserExtensionSettings } from "@/server/user-settings";

/**
 * The task index behind every agenda surface (docs/24_TASKS_AND_AGENDA_PLAN.md
 * §4). Tasks are Markdown lines; `document_tasks` is a disposable projection of
 * them, refreshed lazily on read rather than on save — saves mostly happen in
 * `scripts/collab-server.mjs`, a plain-JS process that could only index with a
 * second copy of the parser.
 *
 * Scope is personal: only documents the user owns, and not in the Bin.
 */

type Executor = Pick<typeof db, "select" | "delete" | "insert" | "execute">;

/**
 * The documents task listings draw from: the user's own, not in the Bin, and
 * not a dot document (`isHiddenDocumentTitle` in lib/folder-paths.ts; a
 * folder's `.template`, docs/31_FOLDER_TEMPLATES_PLAN.md), so a `- [ ]` in a
 * template is not a task. Applied when listing, never when indexing, so
 * renaming a document to or from a dot title needs no reindex. Every listing
 * (agenda, Tasks page and `scope=all` blocks, Done view, agent `listTasks`)
 * filters through this; the live overlay (`mergeLiveTasks`) mirrors it.
 */
function listedTaskDocument(userId: string) {
  return and(
    eq(documents.ownerId, userId),
    isNull(documents.deletedAt),
    sql`ltrim(${documents.title}) not like '.%'`,
  );
}

/** Documents reindexed per query batch, bounding how much Markdown is loaded at once. */
const reindexBatchSize = 25;

/**
 * Reparses every owned document whose `updated_at` moved past its index stamp
 * (or that was never indexed). Costs one comparison query when nothing changed.
 *
 * Concurrent calls for one user are coalesced (`createCoalescedRunner`): the
 * agenda, Tasks page, panels and query blocks often ask at the same moment, and
 * N simultaneous reads now cost at most two refreshes in this process — never
 * one that chose its stale set before a caller's latest save.
 */
export const ensureTaskIndexFresh: (userId: string) => Promise<void> =
  createCoalescedRunner((userId) => refreshTaskIndex(userId));

async function refreshTaskIndex(userId: string): Promise<void> {
  const stale = await db
    .select({ id: documents.id })
    .from(documents)
    .leftJoin(documentTaskIndex, eq(documentTaskIndex.documentId, documents.id))
    .where(
      and(
        eq(documents.ownerId, userId),
        isNull(documents.deletedAt),
        or(
          isNull(documentTaskIndex.documentId),
          lt(documentTaskIndex.sourceUpdatedAt, documents.updatedAt),
        ),
      ),
    );

  for (let start = 0; start < stale.length; start += reindexBatchSize) {
    const ids = stale.slice(start, start + reindexBatchSize).map((row) => row.id);
    const rows = await db
      .select({
        id: documents.id,
        markdown: documents.markdown,
        // Kept as text: a JS Date drops Postgres's microseconds, so a stamp
        // round-tripped through one would always look older than `updated_at`
        // and every read would reindex everything.
        updatedAt: sql<string>`${documents.updatedAt}::text`,
      })
      .from(documents)
      .where(inArray(documents.id, ids));

    for (const row of rows) {
      await reindexDocumentTasks({
        documentId: row.id,
        markdown: row.markdown,
        sourceUpdatedAt: row.updatedAt,
        onlyIfStale: true,
      });
    }
  }
}

/**
 * Replaces one document's task rows from `markdown` and stamps it as fresh as
 * of `sourceUpdatedAt` (a Postgres timestamptz literal). A per-document advisory
 * lock keeps two concurrent reads from interleaving delete and insert; a newer
 * stamp already in place wins, so a slow reindex of older text cannot overwrite
 * a faster one of newer text.
 *
 * `onlyIfStale` is for the read-path refresh, whose text is the stored row at
 * `sourceUpdatedAt`: an index already stamped at that same moment is skipped
 * too. That index is either from the same stored text or from a live write
 * (`reindexAfterWrite`), whose Yjs text can be newer than the debounced store
 * under an equal stamp — so it must not be replaced by the stored text, and
 * redoing the same parse and rewrite would be wasted work either way. Live
 * writes leave it off and still replace an equal stamp.
 */
export async function reindexDocumentTasks(input: {
  documentId: string;
  markdown: string;
  sourceUpdatedAt: string;
  onlyIfStale?: boolean;
}): Promise<void> {
  const supersededBy = (stamp: string) =>
    input.onlyIfStale
      ? sql<boolean>`${documentTaskIndex.sourceUpdatedAt} >= ${stamp}::timestamptz`
      : sql<boolean>`${documentTaskIndex.sourceUpdatedAt} > ${stamp}::timestamptz`;
  const isSuperseded = async (executor: Executor) => {
    const [current] = await executor
      .select({ superseded: supersededBy(input.sourceUpdatedAt) })
      .from(documentTaskIndex)
      .where(eq(documentTaskIndex.documentId, input.documentId));

    return current?.superseded === true;
  };

  // Checked before parsing as well as under the lock: a refresh another
  // request already finished should not cost a parse of the whole document.
  if (input.onlyIfStale && (await isSuperseded(db))) {
    return;
  }

  const tasks = parseTasks(input.markdown);

  await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`document_tasks:${input.documentId}`}))`,
    );

    if (await isSuperseded(tx)) {
      return;
    }

    await writeTaskRows(tx, input.documentId, tasks);

    await tx
      .insert(documentTaskIndex)
      .values({
        documentId: input.documentId,
        sourceUpdatedAt: sql`${input.sourceUpdatedAt}::timestamptz`,
      })
      .onConflictDoUpdate({
        target: documentTaskIndex.documentId,
        set: {
          sourceUpdatedAt: sql`${input.sourceUpdatedAt}::timestamptz`,
          indexedAt: sql`now()`,
        },
      });
  });
}

async function writeTaskRows(
  executor: Executor,
  documentId: string,
  tasks: ReturnType<typeof parseTasks>,
) {
  await executor.delete(documentTasks).where(eq(documentTasks.documentId, documentId));

  if (tasks.length === 0) {
    return;
  }

  // 15 columns per row keeps a full 2,000-task document well under Postgres's
  // 65,535 bind-parameter limit in one statement.
  await executor.insert(documentTasks).values(
    tasks.map((task) => ({
      documentId,
      ordinal: task.ordinal,
      line: task.line,
      rawLine: task.rawLine,
      parentOrdinal: task.parentOrdinal,
      status: task.status,
      text: task.text,
      note: task.note,
      heading: task.heading,
      dueDay: task.dueDay,
      dueTime: task.dueTime,
      doneDay: task.doneDay,
      priority: task.priority,
      repeat: task.repeat,
    })),
  );
}

export type AgendaTask = {
  documentId: string;
  documentTitle: string;
  ordinal: number;
  line: number;
  rawLine: string;
  parentOrdinal: number | null;
  status: TaskStatus;
  text: string;
  heading: string | null;
  /** Null only for undated tasks in the Inbox document. */
  dueDay: string | null;
  dueTime: string | null;
  doneDay: string | null;
  priority: TaskPriority | null;
  repeat: string | null;
};

export type TaskAgenda = {
  /**
   * Open or in-progress dated tasks due on or before `through`, oldest first,
   * plus dated tasks completed `today`, so a tick does not make its row vanish,
   * plus the Inbox's undated tasks (last).
   */
  tasks: AgendaTask[];
  /** Open dated tasks due after `through`. */
  laterCount: number;
};

/** Enough for a sidebar; the Tasks page (slice 5) will page properly. */
const agendaLimit = 300;

/**
 * Open and in-progress tasks with a due day up to and including `through`,
 * from documents `userId` owns, plus dated tasks completed on `today`. Overdue
 * tasks are included however old: the caller buckets them against the viewer's
 * own "today".
 */
export async function listAgendaTasks(
  userId: string,
  today: string,
  through: string,
  inboxDocumentId: string | null = null,
): Promise<TaskAgenda> {
  const owned = listedTaskDocument(userId);
  const ownedOpen = and(owned, inArray(documentTasks.status, ["open", "in_progress"]));
  const doneToday = and(owned, eq(documentTasks.status, "done"), eq(documentTasks.doneDay, today));
  const dated = or(
    and(ownedOpen, lte(documentTasks.dueDay, through)),
    and(doneToday, isNotNull(documentTasks.dueDay)),
  );
  // Undated tasks only reach the agenda from the Inbox; anywhere else they
  // are backlog (plan §2), or every old checklist would flood the list.
  const inbox = inboxDocumentId
    ? and(
        eq(documentTasks.documentId, inboxDocumentId),
        isNull(documentTasks.dueDay),
        or(ownedOpen, doneToday),
      )
    : undefined;

  const [rows, [later]] = await Promise.all([
    db
      .select({
        documentId: documentTasks.documentId,
        documentTitle: documents.title,
        ordinal: documentTasks.ordinal,
        line: documentTasks.line,
        rawLine: documentTasks.rawLine,
        parentOrdinal: documentTasks.parentOrdinal,
        status: documentTasks.status,
        text: documentTasks.text,
        heading: documentTasks.heading,
        dueDay: documentTasks.dueDay,
        dueTime: documentTasks.dueTime,
        doneDay: documentTasks.doneDay,
        priority: documentTasks.priority,
        repeat: documentTasks.repeat,
      })
      .from(documentTasks)
      .innerJoin(documents, eq(documents.id, documentTasks.documentId))
      .where(inbox ? or(dated, inbox) : dated)
      .orderBy(
        sql`${documentTasks.dueDay} asc nulls last`,
        sql`${documentTasks.dueTime} asc nulls last`,
        sql`case ${documentTasks.priority} when 'high' then 0 when 'medium' then 1 when 'low' then 2 else 3 end`,
        asc(documents.title),
        asc(documentTasks.ordinal),
      )
      .limit(agendaLimit),
    db
      .select({ value: count() })
      .from(documentTasks)
      .innerJoin(documents, eq(documents.id, documentTasks.documentId))
      .where(and(ownedOpen, gt(documentTasks.dueDay, through))),
  ]);

  return { tasks: rows, laterCount: later?.value ?? 0 };
}

/** The task's line is gone, changed, or ambiguous since the caller last read it. */
export class TaskMovedError extends Error {
  constructor() {
    super("This task changed since the list was loaded.");
    this.name = "TaskMovedError";
  }
}

/**
 * Applies one task change to the live document through the collaboration
 * layer (so it merges with anyone editing), then reindexes the document from
 * the text that write produced.
 *
 * The write records no restore point: a checkbox tick is not worth one, and the
 * collab server's own threshold versioning still applies. Reindexing from the
 * returned text matters because `documents.markdown` only catches up when the
 * collab server's debounced store runs; a refetch before then would otherwise
 * read the old line and revert the tick. The stamp stays at the document's
 * current `updated_at`, so that store triggers one more reindex from the same
 * text.
 */
export async function applyTaskChange(
  userId: string,
  input: {
    documentId: string;
    line: number;
    rawLine: string;
    change: TaskChange;
    today: string;
    stampDone?: boolean;
  },
): Promise<string> {
  const { markdown } = await withDocumentWriteLock(input.documentId, () => withLiveDocumentText(
    userId,
    input.documentId,
    (ytext) => {
      const text = ytext.toString();
      const edits = planTaskDocumentEdit(text, input.line, input.rawLine, input.change, input.today, { stampDone: input.stampDone });
      if (!edits) throw new TaskMovedError();

      // Edits arrive last-first, so earlier offsets stay valid as each applies.
      for (const edit of edits) {
        const at = edit.from;
        if (edit.to > edit.from) ytext.delete(at, edit.to - edit.from);
        if (edit.insert) ytext.insert(at, edit.insert);
      }
    },
    { origin: "tasks", restorePoint: false },
  ));

  await reindexAfterWrite(input.documentId, markdown);
  return markdown;
}

/**
 * `vault.tasks` extension settings. Capture destination and Inbox pointer; the jsonb
 * column may hold keys this build does not know, which are preserved.
 */
const tasksSettingsSchema = z
  .object({
    inboxDocumentId: z.string().uuid().nullable().optional(),
    captureTarget: z.enum(["inbox", "daily-note"]).optional(),
  })
  .passthrough();

async function readTasksSettings(userId: string) {
  const row = await getUserExtensionSetting({ userId, extensionId: "vault.tasks" });
  const parsed = tasksSettingsSchema.safeParse(row?.settings ?? {});
  return parsed.success ? parsed.data : {};
}

async function isUsableInbox(userId: string, documentId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: documents.id })
    .from(documents)
    .where(
      and(eq(documents.id, documentId), eq(documents.ownerId, userId), isNull(documents.deletedAt)),
    )
    .limit(1);
  return Boolean(row);
}

/**
 * The Inbox document's id when it still exists and is still the user's, else
 * null. Never creates one: reading the agenda should not make documents.
 */
export async function getInboxDocumentId(userId: string): Promise<string | null> {
  const { inboxDocumentId } = await readTasksSettings(userId);
  return inboxDocumentId && (await isUsableInbox(userId, inboxDocumentId))
    ? inboxDocumentId
    : null;
}

/**
 * The capture target. Remembered by id, so renaming or moving it is fine; if it
 * was deleted (or is in the Bin, or changed owner) a fresh "Inbox" is created
 * at the root and remembered instead (plan §6.3).
 */
export async function resolveInboxDocument(userId: string): Promise<string> {
  const existing = await getInboxDocumentId(userId);
  if (existing) return existing;

  const { id } = await createDocumentForUser(userId, { title: "Inbox" });
  const settings = await readTasksSettings(userId);

  await upsertUserExtensionSettings({
    userId,
    extensionId: "vault.tasks",
    settings: { ...settings, inboxDocumentId: id },
  });

  return id;
}

/** Reuses an owned root note titled with the caller's local day. */
async function resolveDailyNoteDocument(userId: string, day: string): Promise<string> {
  return db.transaction(async (tx) => {
    // Serialize concurrent captures for this owner so both cannot create a
    // separate note when the first one has not committed yet.
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
    const [existing] = await tx.select({ id: documents.id }).from(documents)
      .where(and(
        eq(documents.ownerId, userId),
        eq(documents.title, day),
        isNull(documents.folderId),
        isNull(documents.owningGroupId),
        isNull(documents.deletedAt),
      ))
      .orderBy(asc(documents.createdAt), asc(documents.id))
      .limit(1);
    if (existing) return existing.id;
    const [created] = await tx.insert(documents).values({ ownerId: userId, title: day })
      .returning({ id: documents.id });
    await tx.insert(documentPermissions).values({ documentId: created.id, userId, role: "owner" });
    // Delivered on commit: the file tree gains the new daily note.
    await publishLiveEvent({ topic: "docs", ids: [created.id] }, tx);
    return created.id;
  });
}

export type CaptureResult = CapturedTask & {
  documentId: string;
  destination: string;
  /** 0-based line the task landed on; with `line`, what Undo needs. */
  lineIndex: number;
};

/**
 * Appends one task line to Inbox or today's note through collaboration, then
 * reindexes from the returned text.
 * Null when the input holds no task text.
 */
export async function captureTask(
  userId: string,
  input: { text: string; today: string; targetDocumentId?: string | null },
): Promise<CaptureResult | null> {
  if (!isValidDayKey(input.today)) throw new Error("Invalid capture day.");
  let captured = parseCapture(input.text, input.today);
  if (!captured) return null;

  // An explicit target (picked in the capture box) wins over `#Title`, which
  // only counts when it names exactly one of the user's documents; otherwise
  // it stays in the task's words as typed.
  let target: { id: string; title: string } | null = null;
  if (input.targetDocumentId) {
    const access = await getDocumentAccess(userId, input.targetDocumentId);
    const [row] = access.canEdit
      ? await db
          .select({ id: documents.id, title: documents.title })
          .from(documents)
          .where(and(eq(documents.id, input.targetDocumentId), isNull(documents.deletedAt)))
          .limit(1)
      : [];
    if (!row) throw new Error("That document was not found or you cannot edit it.");
    target = row;
  } else if (captured.target) {
    const found = await findOwnedDocumentByTitleForUser(userId, captured.target);
    if (found) {
      target = { id: found.documentId, title: found.title };
    } else {
      const token = /\s/.test(captured.target) ? `#[[${captured.target}]]` : `#${captured.target}`;
      const text = `${captured.text} ${token}`;
      captured = { ...captured, text, target: null, line: buildTaskLine({ ...captured, text }) };
    }
  }

  if (target) {
    const result = await appendCapturedLine(userId, target.id, captured);
    return { ...result, destination: target.title };
  }

  const settings = await readTasksSettings(userId);
  const dailyNote = settings.captureTarget === "daily-note";
  if (dailyNote && !captured.due) {
    const due = { day: input.today, time: null };
    captured = { ...captured, due, line: buildTaskLine({ ...captured, due }) };
  }

  const documentId = dailyNote
    ? await resolveDailyNoteDocument(userId, input.today)
    : await resolveInboxDocument(userId);
  const result = await appendCapturedLine(userId, documentId, captured);
  return { ...result, destination: dailyNote ? input.today : "Inbox" };
}

/** Appends a captured task's line through collaboration and reindexes. */
async function appendCapturedLine(
  userId: string,
  documentId: string,
  captured: CapturedTask,
): Promise<Omit<CaptureResult, "destination">> {
  let lineIndex = 0;

  await writeDocument(userId, documentId, (ytext) => {
    const { edit, lineIndex: at } = planBlockAppend(ytext.toString(), captured.line);
    lineIndex = at;
    applyEdit(ytext, edit);
  });

  return { ...captured, documentId, lineIndex };
}

/** Append a captured task to a specific owned document using the same live write path as Inbox capture. */
export async function addTaskToDocument(
  userId: string,
  documentId: string,
  input: { text: string; today: string },
): Promise<CaptureResult | null> {
  const captured = parseCapture(input.text, input.today);
  if (!captured) return null;
  const access = await getDocumentAccess(userId, documentId);
  if (!access.canEdit) throw new Error("Document not found or you cannot edit it.");
  return { ...(await appendCapturedLine(userId, documentId, captured)), destination: "document" };
}

/** Owner-scoped indexed tasks for agent discovery. Refresh before querying. */
export async function listAgentTasks(userId: string, input: {
  from?: string;
  to?: string;
  includeDone?: boolean;
  limit?: number;
  /** Only documents filed directly in one of these folders. */
  folderIds?: string[];
  /** Case-insensitive substring of the task text. */
  text?: string;
}) {
  if (input.folderIds?.length === 0) return [];
  await ensureTaskIndexFresh(userId);
  const conditions = [listedTaskDocument(userId)];
  conditions.push(inArray(documentTasks.status, input.includeDone ? ["open", "in_progress", "done"] : ["open", "in_progress"]));
  if (input.from) conditions.push(gte(documentTasks.dueDay, input.from));
  if (input.to) conditions.push(lte(documentTasks.dueDay, input.to));
  if (input.folderIds) conditions.push(inArray(documents.folderId, input.folderIds));
  if (input.text?.trim()) {
    conditions.push(ilike(documentTasks.text, `%${input.text.trim().replace(/[%_\\]/g, "\\$&")}%`));
  }
  return db.select({
    documentId: documentTasks.documentId,
    documentTitle: documents.title,
    folderId: documents.folderId,
    heading: documentTasks.heading,
    ordinal: documentTasks.ordinal,
    line: documentTasks.line,
    rawLine: documentTasks.rawLine,
    status: documentTasks.status,
    text: documentTasks.text,
    dueDay: documentTasks.dueDay,
    dueTime: documentTasks.dueTime,
    doneDay: documentTasks.doneDay,
    priority: documentTasks.priority,
        repeat: documentTasks.repeat,
  }).from(documentTasks)
    .innerJoin(documents, eq(documents.id, documentTasks.documentId))
    .where(and(...conditions))
    .orderBy(
      sql`${documentTasks.dueDay} asc nulls last`,
      sql`${documentTasks.dueTime} asc nulls last`,
      sql`case ${documentTasks.priority} when 'high' then 0 when 'medium' then 1 when 'low' then 2 else 3 end`,
      asc(documents.title), asc(documentTasks.ordinal),
    )
    .limit(input.limit ?? 200);
}

/** Resolve a stable task handle without paging through unrelated tasks. */
export async function getAgentTask(userId: string, documentId: string, ordinal: number) {
  await ensureTaskIndexFresh(userId);
  const [task] = await db.select({ line: documentTasks.line, rawLine: documentTasks.rawLine })
    .from(documentTasks)
    .innerJoin(documents, eq(documents.id, documentTasks.documentId))
    .where(and(eq(documents.ownerId, userId), isNull(documents.deletedAt),
      eq(documentTasks.documentId, documentId), eq(documentTasks.ordinal, ordinal)))
    .limit(1);
  return task ?? null;
}

/** Undo for a capture: removes that line, if it is still exactly there. */
export async function removeCapturedTask(
  userId: string,
  input: { documentId: string; line: number; rawLine: string },
): Promise<void> {
  const { markdown } = await withLiveDocumentText(
    userId,
    input.documentId,
    (ytext) => {
      const text = ytext.toString();
      const located = locateTaskLine(text, input.line, input.rawLine);
      if (!located) throw new TaskMovedError();

      const end = text.indexOf("\n", located.offset);
      ytext.delete(located.offset, (end === -1 ? text.length : end + 1) - located.offset);
    },
    { origin: "tasks", restorePoint: false },
  );

  await reindexAfterWrite(input.documentId, markdown);
}

export type TaskLocator = { documentId: string; line: number; rawLine: string };
export type TaskOperation = z.infer<typeof taskOperationSchema>;
export type TaskUndo = z.infer<typeof taskUndoSchema>;
type TaskBlock = TaskUndo["removed"][number];

export type TaskOperationResult = {
  /** Tasks changed, deleted or moved. */
  applied: number;
  /** Tasks whose line moved or changed since the caller read it; left alone. */
  skipped: number;
  /** For deletes and moves; null for field changes. */
  undo: TaskUndo | null;
  /** A move's destination, for the confirmation. */
  targetTitle: string | null;
};

function applyEdit(ytext: Y.Text, edit: TextEdit) {
  if (edit.to > edit.from) ytext.delete(edit.from, edit.to - edit.from);
  if (edit.insert) ytext.insert(edit.from, edit.insert);
}

/** One permission-checked live write to one document, then a reindex and notice. */
async function writeDocument(userId: string, documentId: string, mutate: (ytext: Y.Text) => void) {
  const { markdown } = await withDocumentWriteLock(documentId, () =>
    withLiveDocumentText(userId, documentId, (ytext) => mutate(ytext), {
      origin: "tasks",
      restorePoint: false,
    }),
  );
  await reindexAfterWrite(documentId, markdown);
}

/**
 * The workspace's one write path for tasks (plan §5.5): a field change, a
 * delete, or a move to another document, over one or many tasks. Each source
 * document is one collaboration write, applied bottom-up so the lines still to
 * come stay where the caller saw them. A task whose line changed since the
 * caller read it is skipped, never guessed at; when every task was skipped the
 * whole call fails with `TaskMovedError`.
 *
 * Deletes and moves take the task's whole item (note and subtasks) and return
 * an `undo` record for `undoTaskOperation`. A move appends the items, dedented,
 * to the end of the target document in reading order, after removing them.
 */
export async function runTaskOperation(
  userId: string,
  input: { today: string; items: TaskLocator[]; operation: TaskOperation },
): Promise<TaskOperationResult> {
  const { today, operation } = input;
  let target: { id: string; title: string } | null = null;

  if (operation.kind === "move") {
    const access = await getDocumentAccess(userId, operation.targetDocumentId);
    const [row] = access.canEdit
      ? await db
          .select({ id: documents.id, title: documents.title })
          .from(documents)
          .where(and(eq(documents.id, operation.targetDocumentId), isNull(documents.deletedAt)))
          .limit(1)
      : [];
    if (!row) throw new Error("That document was not found or you cannot edit it.");
    target = row;
  }

  const byDocument = new Map<string, TaskLocator[]>();
  for (const item of input.items) {
    // Moving a task into the document it is already in does nothing.
    if (target && item.documentId === target.id) continue;
    const list = byDocument.get(item.documentId) ?? [];
    list.push(item);
    byDocument.set(item.documentId, list);
  }

  let applied = 0;
  let skipped = input.items.length - [...byDocument.values()].reduce((sum, list) => sum + list.length, 0);
  const removed: TaskBlock[] = [];

  for (const [documentId, items] of byDocument) {
    const bottomUp = [...items].sort((a, b) => b.line - a.line);

    await writeDocument(userId, documentId, (ytext) => {
      for (const item of bottomUp) {
        const text = ytext.toString();

        if (operation.kind === "change") {
          const edits = planTaskDocumentEdit(text, item.line, item.rawLine, operation.change, today);
          if (!edits) {
            skipped += 1;
            continue;
          }
          for (const edit of edits) applyEdit(ytext, edit);
        } else {
          const removal = planTaskRemoval(text, item.line, item.rawLine);
          if (!removal) {
            skipped += 1;
            continue;
          }
          applyEdit(ytext, removal.edit);
          removed.push({ documentId, lineIndex: removal.lineIndex, block: removal.block });
        }
        applied += 1;
      }
    });
  }

  if (applied === 0) throw new TaskMovedError();
  if (operation.kind === "change") return { applied, skipped, undo: null, targetTitle: null };

  const appended: TaskBlock[] = [];

  if (target) {
    const destination = target;
    // Reading order: by source document as given, then top to bottom.
    const order = [...byDocument.keys()];
    const blocks = [...removed]
      .sort((a, b) => order.indexOf(a.documentId) - order.indexOf(b.documentId) || a.lineIndex - b.lineIndex)
      .map((entry) => dedentTaskBlock(entry.block))
      .join("\n");

    try {
      await writeDocument(userId, destination.id, (ytext) => {
        const { edit, lineIndex } = planBlockAppend(ytext.toString(), blocks);
        applyEdit(ytext, edit);
        appended.push({ documentId: destination.id, lineIndex, block: blocks });
      });
    } catch (error) {
      // Nothing may be lost: put the tasks back where they came from.
      await restoreTaskBlocks(userId, removed).catch((restoreError: unknown) =>
        console.error("Could not restore tasks after a failed move", restoreError),
      );
      throw error;
    }
  }

  return { applied, skipped, undo: { removed, appended }, targetTitle: target?.title ?? null };
}

/** Puts removed blocks back at their old lines, top to bottom per document. */
async function restoreTaskBlocks(userId: string, blocks: TaskBlock[]) {
  const byDocument = new Map<string, TaskBlock[]>();
  for (const block of blocks) byDocument.set(block.documentId, [...(byDocument.get(block.documentId) ?? []), block]);

  for (const [documentId, list] of byDocument) {
    await writeDocument(userId, documentId, (ytext) => {
      // Ascending: each insert returns the lines below it to where they were.
      for (const entry of [...list].sort((a, b) => a.lineIndex - b.lineIndex)) {
        applyEdit(ytext, planTaskRestore(ytext.toString(), entry.lineIndex, entry.block));
      }
    });
  }
}

/**
 * Undo for a delete or move. A moved block is taken out of its destination
 * only if it is still there unedited; otherwise the destination is left alone
 * and the originals still come back (a duplicate beats a loss).
 */
export async function undoTaskOperation(userId: string, undo: TaskUndo): Promise<void> {
  for (const entry of undo.appended) {
    await writeDocument(userId, entry.documentId, (ytext) => {
      const removal = planBlockRemoval(ytext.toString(), entry.lineIndex, entry.block);
      if (removal) applyEdit(ytext, removal);
    });
  }
  await restoreTaskBlocks(userId, undo.removed);
}

export type CompletedTask = Omit<PageTask, "doneDay"> & { doneDay: string };

/** Tasks completed on or after `since` (newest first), for the Tasks page's Done view. */
export async function listCompletedTasks(userId: string, since: string): Promise<CompletedTask[]> {
  const rows = await db
    .select({
      documentId: documentTasks.documentId,
      documentTitle: documents.title,
      folderId: documents.folderId,
      ordinal: documentTasks.ordinal,
      line: documentTasks.line,
      rawLine: documentTasks.rawLine,
      parentOrdinal: documentTasks.parentOrdinal,
      status: documentTasks.status,
      text: documentTasks.text,
      note: documentTasks.note,
      heading: documentTasks.heading,
      dueDay: documentTasks.dueDay,
      dueTime: documentTasks.dueTime,
      doneDay: documentTasks.doneDay,
      priority: documentTasks.priority,
      repeat: documentTasks.repeat,
    })
    .from(documentTasks)
    .innerJoin(documents, eq(documents.id, documentTasks.documentId))
    .where(
      and(
        listedTaskDocument(userId),
        eq(documentTasks.status, "done"),
        gte(documentTasks.doneDay, since),
      ),
    )
    .orderBy(sql`${documentTasks.doneDay} desc`, asc(documents.title), asc(documentTasks.ordinal))
    .limit(500);

  return rows.flatMap((row) => (row.doneDay ? [{ ...row, doneDay: row.doneDay }] : []));
}

export type TaskTargetDocument = { id: string; title: string; path: string | null };

/** Owned documents whose title matches `query`, for "Move to…" and `#` in capture. */
export async function searchTaskTargetDocuments(
  userId: string,
  query: string,
  limit = 8,
): Promise<TaskTargetDocument[]> {
  const term = query.trim().replace(/[%_\\]/g, "\\$&");
  const rows = await db
    .select({ id: documents.id, title: documents.title, folderId: documents.folderId })
    .from(documents)
    .where(
      and(
        eq(documents.ownerId, userId),
        isNull(documents.deletedAt),
        term ? ilike(documents.title, `%${term}%`) : undefined,
      ),
    )
    // Prefix matches first, then the most recently edited.
    .orderBy(
      sql`case when ${documents.title} ilike ${`${term}%`} then 0 else 1 end`,
      sql`${documents.updatedAt} desc`,
    )
    .limit(limit);

  if (rows.length === 0) return [];
  const paths = new Map((await listAccessibleFoldersForUser(userId)).map((folder) => [folder.id, folder.path]));
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    path: row.folderId ? (paths.get(row.folderId) ?? null) : null,
  }));
}

async function reindexAfterWrite(documentId: string, markdown: string) {
  const [row] = await db
    .select({ updatedAt: sql<string>`${documents.updatedAt}::text` })
    .from(documents)
    .where(eq(documents.id, documentId));

  if (row) {
    await reindexDocumentTasks({ documentId, markdown, sourceUpdatedAt: row.updatedAt });
  }

  // The index already holds the new text, so other tabs and devices can
  // refetch now rather than after the collab server's debounced store.
  await publishLiveEvent({ topic: "tasks", ids: [documentId] });
}

export type PageTask = AgendaTask & {
  folderId: string | null;
  note: string | null;
};

export type TaskPageData = {
  /** Every open or in-progress task (dated or not), plus tasks done today. */
  tasks: PageTask[];
  /** Tag slugs per document, for the tag filter. */
  tagsByDocument: Record<string, string[]>;
  tags: Array<{ slug: string; displayName: string }>;
  /** True when the list hit its ceiling and some tasks are missing. */
  truncated: boolean;
};

/** A page of this size stays responsive to filter client-side. */
const pageTaskLimit = 2000;

/**
 * Everything the Tasks page (slice 5) filters and groups client-side: its
 * Agenda, Week and Month views use the dated tasks, Backlog the undated ones.
 * Personal scope, like the agenda.
 */
export async function listTaskPageData(userId: string, today: string): Promise<TaskPageData> {
  const owned = listedTaskDocument(userId);

  const rows = await db
    .select({
      documentId: documentTasks.documentId,
      documentTitle: documents.title,
      folderId: documents.folderId,
      ordinal: documentTasks.ordinal,
      line: documentTasks.line,
      rawLine: documentTasks.rawLine,
      parentOrdinal: documentTasks.parentOrdinal,
      status: documentTasks.status,
      text: documentTasks.text,
      note: documentTasks.note,
      heading: documentTasks.heading,
      dueDay: documentTasks.dueDay,
      dueTime: documentTasks.dueTime,
      doneDay: documentTasks.doneDay,
      priority: documentTasks.priority,
        repeat: documentTasks.repeat,
    })
    .from(documentTasks)
    .innerJoin(documents, eq(documents.id, documentTasks.documentId))
    .where(
      and(
        owned,
        or(
          inArray(documentTasks.status, ["open", "in_progress"]),
          and(eq(documentTasks.status, "done"), eq(documentTasks.doneDay, today)),
        ),
      ),
    )
    .orderBy(
      sql`${documentTasks.dueDay} asc nulls last`,
      sql`${documentTasks.dueTime} asc nulls last`,
      sql`case ${documentTasks.priority} when 'high' then 0 when 'medium' then 1 when 'low' then 2 else 3 end`,
      asc(documents.title),
      asc(documentTasks.ordinal),
    )
    .limit(pageTaskLimit + 1);

  const truncated = rows.length > pageTaskLimit;
  const tasks = rows.slice(0, pageTaskLimit);
  const documentIds = [...new Set(tasks.map((task) => task.documentId))];
  const tagRows = documentIds.length
    ? await db
        .select({
          documentId: documentTags.documentId,
          slug: tags.slug,
          displayName: tags.displayName,
        })
        .from(documentTags)
        .innerJoin(tags, eq(tags.id, documentTags.tagId))
        .where(inArray(documentTags.documentId, documentIds))
    : [];

  const tagsByDocument: Record<string, string[]> = {};
  const tagNames = new Map<string, string>();

  for (const row of tagRows) {
    (tagsByDocument[row.documentId] ??= []).push(row.slug);
    tagNames.set(row.slug, row.displayName);
  }

  return {
    tasks,
    tagsByDocument,
    tags: [...tagNames]
      .map(([slug, displayName]) => ({ slug, displayName }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName)),
    truncated,
  };
}

export type TaskDetail = {
  task: PageTask;
  /** Direct subtasks in any status, for the checklist and progress. */
  subtasks: Array<{
    ordinal: number;
    line: number;
    rawLine: string;
    status: TaskStatus;
    text: string;
    dueDay: string | null;
  }>;
  /** A few source lines around the task, from the last saved text. */
  context: { startLine: number; lines: string[] };
};

/** The right-panel detail for one task, or null when it is not the user's. */
export async function getTaskDetail(
  userId: string,
  documentId: string,
  ordinal: number,
): Promise<TaskDetail | null> {
  const owned = and(
    eq(documents.id, documentId),
    eq(documents.ownerId, userId),
    isNull(documents.deletedAt),
  );

  const [row] = await db
    .select({
      documentId: documentTasks.documentId,
      documentTitle: documents.title,
      folderId: documents.folderId,
      markdown: documents.markdown,
      ordinal: documentTasks.ordinal,
      line: documentTasks.line,
      rawLine: documentTasks.rawLine,
      parentOrdinal: documentTasks.parentOrdinal,
      status: documentTasks.status,
      text: documentTasks.text,
      note: documentTasks.note,
      heading: documentTasks.heading,
      dueDay: documentTasks.dueDay,
      dueTime: documentTasks.dueTime,
      doneDay: documentTasks.doneDay,
      priority: documentTasks.priority,
        repeat: documentTasks.repeat,
    })
    .from(documentTasks)
    .innerJoin(documents, eq(documents.id, documentTasks.documentId))
    .where(and(owned, eq(documentTasks.ordinal, ordinal)))
    .limit(1);

  if (!row) return null;

  const subtasks = await db
    .select({
      ordinal: documentTasks.ordinal,
      line: documentTasks.line,
      rawLine: documentTasks.rawLine,
      status: documentTasks.status,
      text: documentTasks.text,
      dueDay: documentTasks.dueDay,
    })
    .from(documentTasks)
    .where(and(eq(documentTasks.documentId, documentId), eq(documentTasks.parentOrdinal, ordinal)))
    .orderBy(asc(documentTasks.ordinal));

  const { markdown, ...task } = row;
  const lines = markdown.split(/\r?\n/);
  const startLine = Math.max(0, task.line - 2);

  return {
    task,
    subtasks,
    context: { startLine, lines: lines.slice(startLine, task.line + 4) },
  };
}

export type DocumentTaskSummary = {
  priority: TaskPriority | null;
  repeat: string | null;
  line: number;
  rawLine: string;
  status: TaskStatus;
  text: string;
  dueDay: string | null;
  dueTime: string | null;
  parentOrdinal: number | null;
  ordinal: number;
};

/**
 * One document's tasks, parsed from its saved text rather than read from the
 * index: this serves the document's own side panel, for anyone who can read
 * it (shared documents included), and the index only covers owned documents.
 * Null when the viewer cannot read it.
 */
export async function listDocumentTasks(
  userId: string,
  documentId: string,
): Promise<DocumentTaskSummary[] | null> {
  const access = await getDocumentAccess(userId, documentId);
  if (!access.canRead) return null;

  const [row] = await db
    .select({ markdown: documents.markdown })
    .from(documents)
    .where(and(eq(documents.id, documentId), isNull(documents.deletedAt)))
    .limit(1);

  if (!row) return null;

  return parseTasks(row.markdown).map((task) => ({
    line: task.line,
    rawLine: task.rawLine,
    status: task.status,
    priority: task.priority,
    repeat: task.repeat,
    text: task.text,
    dueDay: task.dueDay,
    dueTime: task.dueTime,
    parentOrdinal: task.parentOrdinal,
    ordinal: task.ordinal,
  }));
}
