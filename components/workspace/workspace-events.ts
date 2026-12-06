import type { WorkspaceDocumentItem } from "@/components/workspace/workspace-types";

/*
 * This tab's optimistic document changes. The live file tree
 * (`lib/live/bindings/tree.ts`) patches its query cache from these at once —
 * a title typed in the editor, a rename or Move to Bin in the Files panel, a
 * document just created — and the server's live notice for the write then
 * reconciles it (docs/29_LIVE_UPDATES_PLAN.md §2.1). Tabs, open editors and
 * task views listen too.
 */

export const workspaceDocumentChangedEvent = "vault:workspace-document-changed";
export const workspaceDocumentRemovedEvent = "vault:workspace-document-removed";

export type WorkspaceDocumentChangedDetail = Partial<
  Omit<WorkspaceDocumentItem, "updatedAt">
> & {
  id: string;
  updatedAt?: string;
  /**
   * The title was changed outside the document's editor (the Files panel's
   * "Rename"). Open editors adopt it; their own keystroke echoes leave this
   * unset so an emptied title field isn't overwritten with the fallback.
   */
  renamed?: boolean;
};

export function dispatchWorkspaceDocumentChanged(
  detail: WorkspaceDocumentChangedDetail,
) {
  if (typeof window === "undefined") {
    return;
  }

  window.dispatchEvent(
    new CustomEvent(workspaceDocumentChangedEvent, { detail }),
  );
}

export function subscribeToWorkspaceDocumentChanges(
  listener: (detail: WorkspaceDocumentChangedDetail) => void,
) {
  if (typeof window === "undefined") {
    return () => undefined;
  }

  const handler = (event: Event) => {
    if (!(event instanceof CustomEvent)) {
      return;
    }

    const detail = event.detail as WorkspaceDocumentChangedDetail | undefined;

    if (!detail?.id) {
      return;
    }

    listener(detail);
  };

  window.addEventListener(workspaceDocumentChangedEvent, handler);

  return () => {
    window.removeEventListener(workspaceDocumentChangedEvent, handler);
  };
}

export type WorkspaceDocumentRemovedDetail = {
  id: string;
};

export function dispatchWorkspaceDocumentRemoved(
  detail: WorkspaceDocumentRemovedDetail,
) {
  if (typeof window === "undefined") {
    return;
  }

  window.dispatchEvent(
    new CustomEvent(workspaceDocumentRemovedEvent, { detail }),
  );
}

export function subscribeToWorkspaceDocumentRemovals(
  listener: (detail: WorkspaceDocumentRemovedDetail) => void,
) {
  if (typeof window === "undefined") {
    return () => undefined;
  }

  const handler = (event: Event) => {
    if (!(event instanceof CustomEvent)) {
      return;
    }

    const detail = event.detail as WorkspaceDocumentRemovedDetail | undefined;

    if (!detail?.id) {
      return;
    }

    listener(detail);
  };

  window.addEventListener(workspaceDocumentRemovedEvent, handler);

  return () => {
    window.removeEventListener(workspaceDocumentRemovedEvent, handler);
  };
}

export const workspaceTabOpenedEvent = "vault:workspace-tab-opened";

export type WorkspaceTabOpenedDetail = {
  href: string;
  title: string;
};

/**
 * Asks the tab strip to open a tab **without navigating to it**.
 *
 * `/def` is the reason this exists: it creates a definition document while the
 * author is mid-sentence, and moving the viewport to a blank document to name a
 * term costs more than it saves. The stub waits in the strip instead.
 */
export function dispatchWorkspaceOpenTab(detail: WorkspaceTabOpenedDetail) {
  if (typeof window === "undefined") {
    return;
  }

  window.dispatchEvent(new CustomEvent(workspaceTabOpenedEvent, { detail }));
}

export function subscribeToWorkspaceTabOpened(
  listener: (detail: WorkspaceTabOpenedDetail) => void,
) {
  if (typeof window === "undefined") {
    return () => undefined;
  }

  const handler = (event: Event) => {
    if (!(event instanceof CustomEvent)) {
      return;
    }

    const detail = event.detail as WorkspaceTabOpenedDetail | undefined;

    if (!detail?.href) {
      return;
    }

    listener(detail);
  };

  window.addEventListener(workspaceTabOpenedEvent, handler);

  return () => {
    window.removeEventListener(workspaceTabOpenedEvent, handler);
  };
}

export const workspaceCloseActiveTabEvent = "vault:workspace-close-active-tab";

/**
 * Asks the tab strip to close the active tab, as its X button would. For entry
 * points outside the strip (the command palette); the `global.closeTab`
 * shortcut is handled by the strip itself.
 */
export function dispatchWorkspaceCloseActiveTab() {
  if (typeof window === "undefined") {
    return;
  }

  window.dispatchEvent(new Event(workspaceCloseActiveTabEvent));
}

export function subscribeToWorkspaceCloseActiveTab(listener: () => void) {
  if (typeof window === "undefined") {
    return () => undefined;
  }

  window.addEventListener(workspaceCloseActiveTabEvent, listener);

  return () => {
    window.removeEventListener(workspaceCloseActiveTabEvent, listener);
  };
}

export const workspaceTabCommandEvent = "vault:workspace-tab-command";

export type WorkspaceTabCommand = "new" | "reopen";

/**
 * Asks the tab strip to open a new tab or reopen the last closed one, for
 * entry points outside it (the command palette). The strip handles the
 * keyboard shortcuts itself.
 */
export function dispatchWorkspaceTabCommand(command: WorkspaceTabCommand) {
  if (typeof window === "undefined") {
    return;
  }

  window.dispatchEvent(
    new CustomEvent(workspaceTabCommandEvent, { detail: command }),
  );
}

export function subscribeToWorkspaceTabCommand(
  listener: (command: WorkspaceTabCommand) => void,
) {
  if (typeof window === "undefined") {
    return () => undefined;
  }

  const handler = (event: Event) => {
    if (!(event instanceof CustomEvent)) {
      return;
    }

    if (event.detail === "new" || event.detail === "reopen") {
      listener(event.detail);
    }
  };

  window.addEventListener(workspaceTabCommandEvent, handler);

  return () => {
    window.removeEventListener(workspaceTabCommandEvent, handler);
  };
}
