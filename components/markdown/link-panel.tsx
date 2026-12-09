"use client";

import { EditorSelection, Facet, StateEffect, StateField, type EditorState } from "@codemirror/state";
import { EditorView, showTooltip, type Tooltip } from "@codemirror/view";
import { FileText, Unlink } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createRoot } from "react-dom/client";

import {
  linkMarkdown,
  linkPanelRequestAt,
  looksLikeUrl,
  matchingDocuments,
  normalizeLinkUrl,
  type LinkPanelDocument,
  type LinkPanelRequest,
  type LinkPanelTarget,
} from "@/components/markdown/link-panel-model";
import { settleLiveObjects } from "@/components/markdown/live-blocks";

/**
 * The link panel (2026-12-08): the toolbar's Link button and its shortcut open
 * a small form under the selection, with the link's text and where it goes (a
 * web address, or a document found by title), instead of writing
 * `[text](https://example.com)` for the author to edit by hand. On a link it
 * edits that link. It writes plain Markdown, and in Live mode the link shows
 * rendered at once (`settleLiveObjects`).
 */
export type LinkPanelConfig = {
  /** The documents the author can link to, loaded when the panel opens. */
  loadDocuments: () => Promise<LinkPanelDocument[]>;
  /** A linked document's title, for a wiki link being edited. */
  documentTitle: (key: string) => string | null;
};

const linkPanelConfig = Facet.define<LinkPanelConfig, LinkPanelConfig | null>({
  combine: (values) => values[0] ?? null,
});

type PanelState = { request: LinkPanelRequest; tooltip: Tooltip } | null;

const setLinkPanel = StateEffect.define<LinkPanelRequest | null>();

function panelTooltip(request: LinkPanelRequest): Tooltip {
  return {
    pos: request.from,
    above: false,
    strictSide: false,
    arrow: false,
    create(view) {
      const dom = document.createElement("div");
      dom.className = "vault-object-tooltip vault-link-panel-tooltip";
      // Keep focus in the panel's fields: a press on its padding or a button
      // must not hand focus back to the editor (which would close it).
      dom.addEventListener("mousedown", (event) => {
        if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
      });
      const root = createRoot(dom);
      root.render(<LinkPanel view={view} request={request} />);
      return { dom, destroy: () => window.setTimeout(() => root.unmount(), 0) };
    },
  };
}

const linkPanelField = StateField.define<PanelState>({
  create: () => null,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setLinkPanel)) {
        return effect.value ? { request: effect.value, tooltip: panelTooltip(effect.value) } : null;
      }
    }

    if (!value) return value;
    // The author went back to the document.
    if (transaction.selection && transaction.isUserEvent("select")) return null;
    if (!transaction.docChanged) return value;

    // Someone else's edit: keep the range on the same text. The tooltip stays
    // the same object, so the panel (and what is typed in it) is not remounted.
    const from = transaction.changes.mapPos(value.request.from, 1);
    const to = Math.max(from, transaction.changes.mapPos(value.request.to, -1));
    return { request: { ...value.request, from, to }, tooltip: value.tooltip };
  },
  provide: (field) => showTooltip.compute([field], (state) => state.field(field)?.tooltip ?? null),
});

/** Whether the link panel is open (the link toolbar stays out of its way). */
export function isLinkPanelOpen(state: EditorState) {
  return Boolean(state.field(linkPanelField, false));
}

export function linkPanelChanged(startState: EditorState, state: EditorState) {
  return startState.field(linkPanelField, false) !== state.field(linkPanelField, false);
}

/** Opens the panel on the link at the selection, or on the selected words. */
export function openLinkPanel(view: EditorView) {
  const state = view.state;
  if (state.readOnly || state.field(linkPanelField, false) === undefined) return false;

  const { from, to, head } = state.selection.main;
  const line = state.doc.lineAt(head);
  const config = state.facet(linkPanelConfig);
  const request = linkPanelRequestAt(line.text, line.from, from, to, head, (key) => config?.documentTitle(key) ?? null);

  view.dispatch({ effects: setLinkPanel.of(request), scrollIntoView: true });
  return true;
}

function closePanel(view: EditorView) {
  if (view.state.field(linkPanelField, false)) view.dispatch({ effects: setLinkPanel.of(null) });
  view.focus();
}

/** Replaces the panel's range with `insert`, caret after it, and closes the panel. */
function writeLink(view: EditorView, insert: string) {
  const current = view.state.field(linkPanelField, false)?.request;
  if (!current) return;

  view.dispatch({
    changes: { from: current.from, to: current.to, insert },
    selection: EditorSelection.cursor(current.from + insert.length),
    effects: setLinkPanel.of(null),
    annotations: settleLiveObjects.of(true),
    scrollIntoView: true,
  });
  view.focus();
}

export function createLinkPanelExtension(config: LinkPanelConfig) {
  return [linkPanelConfig.of(config), linkPanelField];
}

function LinkPanel({ view, request }: { view: EditorView; request: LinkPanelRequest }) {
  const config = view.state.facet(linkPanelConfig);
  const [text, setText] = useState(request.text);
  const [query, setQuery] = useState(
    request.target?.kind === "url" ? request.target.url : request.target?.title ?? "",
  );
  const [chosen, setChosen] = useState<Extract<LinkPanelTarget, { kind: "document" }> | null>(
    request.target?.kind === "document" ? request.target : null,
  );
  const [documents, setDocuments] = useState<LinkPanelDocument[]>([]);
  const [highlight, setHighlight] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    void config?.loadDocuments().then((loaded) => {
      if (live) setDocuments(loaded);
    });
    return () => {
      live = false;
    };
  }, [config]);

  const suggestions = useMemo(
    () => (chosen || looksLikeUrl(query) ? [] : matchingDocuments(documents, query)),
    [chosen, documents, query],
  );

  const apply = (target: LinkPanelTarget | null = null) => {
    const destination =
      target ??
      chosen ??
      (suggestions[highlight] ? toTarget(suggestions[highlight]) : null) ??
      urlTarget(query);

    if (!destination) {
      setProblem(query.trim() ? "Not a web address, and no document has that title." : "Add a web address or a document.");
      return;
    }

    writeLink(view, linkMarkdown(text, destination));
  };

  const removeLink = () => {
    const label =
      text.trim() || (request.target?.kind === "document" ? request.target.title : request.target?.url) || "";
    writeLink(view, label);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>, field: "text" | "link") => {
    if (event.key === "Escape") {
      event.preventDefault();
      closePanel(view);
    } else if (event.key === "Enter") {
      event.preventDefault();
      apply();
    } else if (field === "link" && suggestions.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setHighlight((index) => (index + step + suggestions.length) % suggestions.length);
    }
  };

  return (
    <div
      ref={rootRef}
      className="vault-link-panel"
      role="dialog"
      aria-label={request.editing ? "Edit link" : "Insert link"}
      onBlur={(event) => {
        // Focus left the panel for something other than the editor (which
        // closes it on its own): close, without pulling focus back.
        const next = event.relatedTarget;
        if (next instanceof Node && rootRef.current?.contains(next)) return;
        if (next instanceof Node && view.dom.contains(next)) return;
        if (view.state.field(linkPanelField, false)) view.dispatch({ effects: setLinkPanel.of(null) });
      }}
    >
      <label className="vault-link-panel-row">
        <span>Text</span>
        <input
          autoFocus={!request.text}
          value={text}
          placeholder={chosen?.title ?? "Link text"}
          onChange={(event) => setText(event.currentTarget.value)}
          onKeyDown={(event) => onKeyDown(event, "text")}
        />
      </label>
      <label className="vault-link-panel-row">
        <span>Link</span>
        <input
          autoFocus={Boolean(request.text)}
          value={query}
          placeholder="Paste a link or search documents"
          aria-autocomplete="list"
          aria-controls={suggestions.length ? "vault-link-panel-suggestions" : undefined}
          onChange={(event) => {
            setQuery(event.currentTarget.value);
            setChosen(null);
            setHighlight(0);
            setProblem(null);
          }}
          onKeyDown={(event) => onKeyDown(event, "link")}
        />
      </label>
      {suggestions.length ? (
        <ul id="vault-link-panel-suggestions" className="vault-link-panel-suggestions" role="listbox">
          {suggestions.map((document, index) => (
            <li
              key={document.key}
              role="option"
              aria-selected={index === highlight}
              onMouseEnter={() => setHighlight(index)}
              onClick={() => apply(toTarget(document))}
            >
              <FileText aria-hidden="true" />
              <span className="vault-link-panel-title">{document.title}</span>
              <span className="vault-link-panel-detail">{document.detail}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {problem ? <p className="vault-link-panel-problem">{problem}</p> : null}
      <div className="vault-link-panel-actions">
        {request.editing ? (
          <button type="button" className="vault-object-tool vault-object-tool-text" onClick={removeLink}>
            <Unlink aria-hidden="true" />
            Remove link
          </button>
        ) : null}
        <span className="vault-link-panel-spacer" />
        <button type="button" className="vault-object-tool vault-object-tool-text" onClick={() => closePanel(view)}>
          Cancel
        </button>
        <button type="button" className="vault-link-panel-apply" onClick={() => apply()}>
          {request.editing ? "Save" : "Insert"}
        </button>
      </div>
    </div>
  );
}

function toTarget(document: LinkPanelDocument): LinkPanelTarget {
  return { kind: "document", key: document.key, title: document.title };
}

function urlTarget(raw: string): LinkPanelTarget | null {
  const url = normalizeLinkUrl(raw);
  return url ? { kind: "url", url } : null;
}
