"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";

import { TaskPriorityBadge } from "@/components/tasks/TaskPriorityBadge";
import { TaskRepeatBadge } from "@/components/tasks/TaskRepeatBadge";
import { useLiveDocumentTasks } from "@/components/tasks/use-live-tasks";
import { requestEditorJump } from "@/lib/editor-jump-events";
import { formatDueLabel, todayDayKey } from "@/lib/tasks/dates";
import { applyTaskPatches } from "@/lib/tasks/optimistic";
import { inAgenda, liveRow, mergeLiveTasks } from "@/lib/tasks/overlay";
import { plainTaskText } from "@/lib/tasks/query";
import { loadTaskAgenda } from "@/lib/tasks/shared-agenda";
import { runTaskWrite, useTaskPatches } from "@/lib/tasks/task-writes";
import { compareViewTasks, taskKey } from "@/lib/tasks/views";
import { cn } from "@/lib/utils";
import { subscribeToTasksChanged } from "@/lib/workspace-toast";
import type { TaskAgendaResult } from "@/server/tasks";
import type { AgendaTask } from "@/server/tasks-data";

/**
 * The home page's "Today" section (plan §6.4): what is overdue and due today,
 * tickable in place, below the recent documents. Renders nothing when there is
 * nothing to show, so the new-tab page stays quiet on a clear day. Same row
 * pipeline as the sidebar: live editor tasks, then pending writes.
 */
export function HomeTodayTasks() {
  const [result, setResult] = useState<TaskAgendaResult | null>(null);
  const live = useLiveDocumentTasks();
  const patches = useTaskPatches();

  useEffect(() => {
    let cancelled = false;
    // State is only set in the promise callback, never synchronously here.
    const load = () => {
      void loadTaskAgenda(todayDayKey()).then(
        (next) => {
          if (!cancelled) setResult(next);
        },
        () => {
          if (!cancelled) setResult({ ok: false, error: "" });
        },
      );
    };

    load();
    const unsubscribe = subscribeToTasksChanged(load);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const tasks = useMemo<AgendaTask[]>(() => {
    if (!result?.ok) return [];
    const context = { today: result.today, through: result.through, inboxDocumentId: result.inboxDocumentId };
    const merged = mergeLiveTasks(result.tasks, live, {
      ownedOnly: true,
      include: (task, document) => inAgenda(task, { ...context, documentId: document.documentId }),
      build: (task, document) => liveRow(task, document),
    });
    // Overdue and due today, plus anything ticked off today that was due by now.
    return applyTaskPatches(merged, patches, result.today)
      .filter((task) => inAgenda(task, { ...context, documentId: task.documentId }))
      .filter((task) => task.dueDay !== null && task.dueDay <= result.today)
      .sort(compareViewTasks);
  }, [result, live, patches]);

  const toggle = (task: AgendaTask) =>
    void runTaskWrite([task], { type: "status", status: task.status === "done" ? "open" : "done" });

  if (!result?.ok || tasks.length === 0) {
    return null;
  }

  const open = tasks.filter((task) => task.status !== "done").length;

  return (
    <div className="mt-6 border-t border-border/60 pt-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-medium text-foreground/65">
          Today
        </h2>
        <Link
          href="/tasks"
          className="flex items-center gap-1 text-xs text-muted-foreground transition hover:text-foreground"
        >
          {open} open <ArrowUpRight className="size-3" />
        </Link>
      </div>
      <ul className="mt-2 grid grid-cols-1">
        {tasks.map((task) => {
          const done = task.status === "done";
          const overdue = !done && task.dueDay !== null && task.dueDay < result.today;
          const due = [overdue && task.dueDay ? formatDueLabel(task.dueDay, result.today) : null, task.dueTime]
            .filter(Boolean)
            .join(" · ");
          return (
            <li key={taskKey(task)} className="flex min-w-0 items-center min-h-11 gap-3 py-1.5">
              <button
                type="button"
                role="checkbox"
                aria-checked={done}
                aria-label={done ? "Mark not done" : "Mark done"}
                onClick={() => toggle(task)}
                className="vault-task-box cursor-pointer"
                data-status={task.status}
                data-overdue={overdue ? "true" : undefined}
              />
              <Link
                href={`/docs/${task.documentId}`}
                onClick={() =>
                  requestEditorJump({ documentId: task.documentId, line: task.line, text: task.rawLine })
                }
                className={cn(
                  "min-w-0 flex-1 truncate text-[0.9375rem] transition hover:text-foreground",
                  done ? "text-muted-foreground line-through" : "text-foreground/90",
                )}
              >
                {plainTaskText(task.text) || "Untitled task"}
              </Link>
              <TaskPriorityBadge priority={task.priority} /> <TaskRepeatBadge repeat={task.repeat} />
              <span className="flex max-w-[40%] items-center gap-2 text-xs text-muted-foreground">
                <span className="hidden truncate @sm:block">{task.documentTitle}</span>
                {due ? <span className={cn("truncate", overdue && "text-destructive")}>{due}</span> : null}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
