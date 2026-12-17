import "server-only";

import { z } from "zod";
import { defineServer, parseRecurrence } from "@/lib/extension-api/server";
import manifest from "./manifest";

const day = z.string().refine((value) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3]));
  return date.getUTCFullYear() === +match[1] && date.getUTCMonth() + 1 === +match[2] && date.getUTCDate() === +match[3];
}, "Must be a real YYYY-MM-DD date.").describe("YYYY-MM-DD");
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const today = day.describe("The user's local date, YYYY-MM-DD");
const taskRef = { documentId: z.string().uuid(), ordinal: z.number().int().min(0), today };

export default defineServer(manifest, {
  agentGuide: `A task is a "- [ ] text" line in a document, with an optional :due[YYYY-MM-DD]. Writing or rewriting a document, just write its task lines in it. These actions are for tasks on their own and for changing ones that exist: they keep dates, repeats and subtasks right.
Start with listTasks (narrow it with folder, text or dates), then change a task by its documentId and ordinal. After a delete or move, list again, because later ordinals shift.
addTask without a documentId puts the task in the user's Inbox.`,
  actions: [
    {
      id: "vault.tasks.listTasks", title: "List Markdown tasks",
      description: "List indexed tasks in documents you own. Each comes with its document's path (e.g. 'Courses/CS101/Todo') and heading. `status` is given when it is not open. Omit from and to to include undated tasks.",
      scope: "workspace", mutates: false, permissions: ["document:read"],
      input: z.object({
        from: day.optional(), to: day.optional(), includeDone: z.boolean().default(false), limit: z.number().int().min(1).max(500).default(100),
        folder: z.string().min(1).optional().describe("Folder id or path, e.g. 'Courses/CS101'."),
        recursive: z.boolean().default(true).describe("With folder: include subfolders."),
        text: z.string().optional().describe("Only tasks whose text contains this (case-insensitive)."),
      }),
      async handler(input, context) {
        const tasks = context.tasks;
        if (!tasks) throw new Error("Task read access is required.");
        const args = input as {
          from?: string; to?: string; includeDone?: boolean; limit: number;
          folder?: string; recursive?: boolean; text?: string;
        };
        // One more than asked, to tell a full page from the end.
        const rows = await tasks.list({ ...args, limit: args.limit + 1 });
        const shown = rows.slice(0, args.limit).map((row) => ({
          documentId: row.documentId,
          ordinal: row.ordinal,
          path: row.path,
          heading: row.heading,
          text: row.text,
          ...(row.status === "open" ? {} : { status: row.status }),
          dueDay: row.dueDay,
          dueTime: row.dueTime,
          doneDay: row.doneDay,
          priority: row.priority,
          repeat: row.repeat,
        }));
        return {
          data: { tasks: shown },
          message: rows.length > shown.length
            ? `The first ${shown.length} tasks; there are more. Narrow by folder, text or dates, or raise limit.`
            : `${shown.length} task(s) found.`,
        };
      },
    },
    {
      id: "vault.tasks.addTask", title: "Add a Markdown task",
      description: "Add a task to your Inbox, or to an owned document identified by documentId (preferred: titles can repeat across folders) or by its exact title. A natural-language date at the end is supported.",
      scope: "workspace", mutates: true, permissions: ["document:read", "document:write"],
      input: z.object({
        text: z.string().trim().min(1).max(2000), today,
        documentId: z.string().uuid().optional().describe("Target document you own; takes precedence over documentTitle."),
        documentTitle: z.string().trim().min(1).max(255).optional(),
      }),
      async handler(input, context) {
        if (!context.tasks?.add) throw new Error("Task write access is required.");
        const task = await context.tasks.add(input as { text: string; today: string; documentId?: string; documentTitle?: string });
        return { data: task, message: "Task added." };
      },
    },
    {
      id: "vault.tasks.setTaskStatus", title: "Change a Markdown task's status",
      description: "Set the status of a task returned by listTasks, using its documentId and ordinal. The live line is checked before writing.",
      scope: "workspace", mutates: true, permissions: ["document:read", "document:write"],
      input: z.object({ ...taskRef, status: z.enum(["open", "in_progress", "done", "cancelled"]) }),
      async handler(input, context) {
        if (!context.tasks?.change) throw new Error("Task write access is required.");
        const args = input as { documentId: string; ordinal: number; today: string; status: "open" | "in_progress" | "done" | "cancelled" };
        await context.tasks.change({ ...args, change: { type: "status", status: args.status } });
        return { message: "Task status updated." };
      },
    },
    {
      id: "vault.tasks.setTaskDue", title: "Schedule a Markdown task",
      description: "Set or clear the due date of a task returned by listTasks, using its documentId and ordinal.",
      scope: "workspace", mutates: true, permissions: ["document:read", "document:write"],
      input: z.object({ ...taskRef, day: day.nullable(), time: time.nullable().optional() }),
      async handler(input, context) {
        if (!context.tasks?.change) throw new Error("Task write access is required.");
        const args = input as { documentId: string; ordinal: number; today: string; day: string | null; time?: string | null };
        await context.tasks.change({ ...args, change: { type: "due", day: args.day, time: args.time } });
        return { message: "Task due date updated." };
      },
    },
    {
      id: "vault.tasks.setTaskPriority", title: "Prioritize a Markdown task",
      description: "Set high, medium, or low priority, or clear it with null, for a task returned by listTasks.",
      scope: "workspace", mutates: true, permissions: ["document:read", "document:write"],
      input: z.object({ ...taskRef, priority: z.enum(["high", "medium", "low"]).nullable() }),
      async handler(input, context) {
        if (!context.tasks?.change) throw new Error("Task write access is required.");
        const args = input as { documentId: string; ordinal: number; today: string; priority: "high" | "medium" | "low" | null };
        await context.tasks.change({ ...args, change: { type: "priority", priority: args.priority } });
        return { message: "Task priority updated." };
      },
    },
    {
      id: "vault.tasks.setTaskRepeat", title: "Set task recurrence",
      description: "Set daily, weekly, monthly, yearly, every N days/weeks/months/years (fixed schedule), or after N days/weeks/months/years (from completion). Month/year anchors (on 31 or on 02-29) are retained automatically. Null clears recurrence.",
      scope: "workspace", mutates: true, permissions: ["document:read", "document:write"],
      input: z.object({ ...taskRef, repeat: z.string().max(40).refine((value) => Boolean(parseRecurrence(value))).nullable() }),
      async handler(input, context) {
        if (!context.tasks?.change) throw new Error("Task write access is required.");
        const args = input as { documentId: string; ordinal: number; today: string; repeat: string | null };
        await context.tasks.change({ ...args, change: { type: "repeat", repeat: args.repeat } });
        return { message: "Task recurrence updated." };
      },
    },
    {
      id: "vault.tasks.setTaskText", title: "Rename a Markdown task",
      description: "Replace the words of a task returned by listTasks. Its status, due date, priority and recurrence are kept.",
      scope: "workspace", mutates: true, permissions: ["document:read", "document:write"],
      input: z.object({ ...taskRef, text: z.string().trim().min(1).max(500) }),
      async handler(input, context) {
        if (!context.tasks?.change) throw new Error("Task write access is required.");
        const args = input as { documentId: string; ordinal: number; today: string; text: string };
        await context.tasks.change({ ...args, change: { type: "text", text: args.text } });
        return { message: "Task renamed." };
      },
    },
    {
      id: "vault.tasks.deleteTask", title: "Delete a Markdown task",
      description: "Delete a task returned by listTasks, together with its note and subtasks. Prefer setTaskStatus 'cancelled' when the user wants a record kept. List tasks again afterwards: later ordinals in that document shift.",
      scope: "workspace", mutates: true, permissions: ["document:read", "document:write"],
      input: z.object(taskRef),
      async handler(input, context) {
        if (!context.tasks?.remove) throw new Error("Task write access is required.");
        await context.tasks.remove(input as { documentId: string; ordinal: number; today: string });
        return { message: "Task deleted." };
      },
    },
    {
      id: "vault.tasks.moveTask", title: "Move a Markdown task",
      description: "Move a task returned by listTasks (with its note and subtasks) to the end of another document you can edit, identified by targetDocumentId. List tasks again afterwards: ordinals in both documents change.",
      scope: "workspace", mutates: true, permissions: ["document:read", "document:write"],
      input: z.object({ ...taskRef, targetDocumentId: z.string().uuid() }),
      async handler(input, context) {
        if (!context.tasks?.move) throw new Error("Task write access is required.");
        const result = await context.tasks.move(
          input as { documentId: string; ordinal: number; today: string; targetDocumentId: string },
        );
        return { data: result, message: `Task moved${result.targetTitle ? ` to ${result.targetTitle}` : ""}.` };
      },
    },
  ],
});
