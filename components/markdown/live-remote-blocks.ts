import { type Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import * as Y from "yjs";

import { getMarkdownLiveBlocks, isBlockActive } from "@/components/markdown/live-blocks";

/** The parts of a Hocuspocus/y-protocols awareness this plugin reads. */
type AwarenessLike = {
  clientID: number;
  getStates(): Map<number, Record<string, unknown>>;
  on(event: "change", listener: () => void): void;
  off(event: "change", listener: () => void): void;
};

type RemoteCursor = {
  name: string;
  color: string;
  colorLight: string;
  anchor: number;
  head: number;
};

/** Other users' cursors as document offsets, read from awareness the way y-codemirror writes them. */
export function remoteCursors(awareness: AwarenessLike, ytext: Y.Text): RemoteCursor[] {
  const doc = ytext.doc;
  if (!doc) return [];
  const cursors: RemoteCursor[] = [];

  for (const [clientId, state] of awareness.getStates()) {
    if (clientId === awareness.clientID) continue;
    const cursor = state.cursor as { anchor?: unknown; head?: unknown } | null | undefined;
    const user = state.user as { name?: string; color?: string; colorLight?: string } | undefined;
    if (!cursor?.anchor || !cursor.head || !user?.name) continue;

    try {
      const anchor = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(cursor.anchor), doc);
      const head = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(cursor.head), doc);
      if (!anchor || !head || anchor.type !== ytext || head.type !== ytext) continue;
      const color = user.color ?? "#30bced";
      cursors.push({
        name: user.name,
        color,
        colorLight: user.colorLight ?? `${color}33`,
        anchor: anchor.index,
        head: head.index,
      });
    } catch {
      // A malformed cursor from an old client: skip it.
    }
  }

  return cursors;
}

const PRESENCE_CLASS = "vault-cm-remote-presence";
const SELECTED_CLASS = "vault-cm-remote-selected";

/**
 * Shows other users inside rendered Live blocks. y-codemirror draws remote
 * carets and selections as decorations in the text, which a rendered table,
 * callout, math block or embed replaces, so a collaborator typing in a table
 * was invisible and a selection across blocks lit only the lines between
 * them. A block holding someone's caret gets a ring in their colour with
 * their name; one their selection covers is tinted. Classes and custom
 * properties only, set in a measure pass: the widgets' layout never changes.
 */
export function liveRemoteBlockPresence(ytext: Y.Text, awareness: AwarenessLike): Extension {
  return ViewPlugin.fromClass(
    class {
      private readonly onAwareness = () => this.schedule();

      constructor(readonly view: EditorView) {
        awareness.on("change", this.onAwareness);
        this.schedule();
      }

      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged || update.selectionSet) this.schedule();
      }

      schedule() {
        this.view.requestMeasure({ key: this, read: () => null, write: () => this.apply() });
      }

      apply() {
        const { view } = this;
        const cursors = remoteCursors(awareness, ytext);
        const blocks = getMarkdownLiveBlocks(view.state).filter((block) => !isBlockActive(view.state, block));
        const length = view.state.doc.length;

        for (const element of view.contentDOM.querySelectorAll<HTMLElement>("[data-live-block]")) {
          let position = -1;
          try {
            position = view.posAtDOM(element);
          } catch {
            // Detached mid-update; the next pass catches it.
          }
          const block = blocks.find((candidate) => candidate.from === position);
          const carets = block
            ? cursors.filter((cursor) => {
                const head = Math.min(cursor.head, length);
                return head >= block.from && head <= block.to;
              })
            : [];
          const selections = block
            ? cursors.filter((cursor) => {
                const from = Math.min(cursor.anchor, cursor.head);
                const to = Math.max(cursor.anchor, cursor.head);
                return from !== to && from < block.to && to > block.from;
              })
            : [];

          element.classList.toggle(PRESENCE_CLASS, carets.length > 0);
          element.classList.toggle(SELECTED_CLASS, selections.length > 0);

          if (carets.length > 0) {
            element.style.setProperty("--vault-remote-color", carets[0].color);
            element.dataset.remoteName = carets.map((cursor) => cursor.name).join(", ");
          } else {
            element.style.removeProperty("--vault-remote-color");
            delete element.dataset.remoteName;
          }

          if (selections.length > 0) {
            element.style.setProperty("--vault-remote-selection", selections[0].colorLight);
          } else {
            element.style.removeProperty("--vault-remote-selection");
          }
        }
      }

      destroy() {
        awareness.off("change", this.onAwareness);
        for (const element of this.view.contentDOM.querySelectorAll<HTMLElement>(`.${PRESENCE_CLASS}, .${SELECTED_CLASS}`)) {
          element.classList.remove(PRESENCE_CLASS, SELECTED_CLASS);
          delete element.dataset.remoteName;
        }
      }
    },
  );
}
