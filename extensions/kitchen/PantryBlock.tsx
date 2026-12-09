"use client";

import { Check, ClipboardList, Minus, Plus, Search, ShoppingCart, Snowflake, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { BlockProps } from "@/lib/extension-api";
import { addDaysToDayKey, formatDueLabel, parseNaturalDate, todayDayKey } from "@/lib/extension-api/dates";
import { useExtensionAction } from "@/lib/extension-api/react";
import { cn } from "@/lib/utils";

import {
  KITCHEN_CHANGED,
  freshnessLabel,
  freshnessOf,
  isUrgent,
  storageOf,
  urgencyRank,
  withUserRules,
  type Freshness,
  type ShelfLifeRule,
} from "./lib/freshness";
import { applyPantryOp, refOf, type ItemRef, type PantryOp } from "./lib/ops";
import {
  groupBatches,
  normalizeName,
  parsePantry,
  type PantryItem,
  type PantryLevel,
} from "./lib/pantry";
import { parseQuickAdd } from "./lib/quick-add";
import { PasteDialog } from "./PasteDialog";
import { Ring } from "./Ring";

type OtherKitchen = { id: string; name: string; canEdit: boolean; items: string[] };
type WidgetContext = {
  /** This pantry as a kitchen; `canEdit` is the server's word, for Read mode. */
  self: { id: string; name: string; canEdit: boolean } | null;
  current: string | null;
  kitchens: OtherKitchen[];
  /** The user's shelf-life overrides from the rules note. */
  shelfLife?: ShelfLifeRule[];
};

/** One row: the batches of one thing in one place, oldest first. */
type Row = {
  key: string;
  batches: PantryItem[];
  /** The batch an action applies to: the oldest. */
  first: PantryItem;
  freshness: Freshness;
};

/** A bottom sheet on phones, the standard dialog elsewhere (Tailwind wins over component CSS). */
const SHEET =
  "vault-pantry-dialog max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:translate-x-0 max-sm:translate-y-0 max-sm:max-w-full max-sm:rounded-b-none max-sm:pb-[calc(1.25rem+env(safe-area-inset-bottom))]";
const TITLE = "vault-pantry-dialog-title font-heading text-[1.6rem] font-normal leading-tight";

const LEVEL_LABEL: Record<PantryLevel, string> = { full: "Full", half: "Half", low: "Low" };
const LEVEL_FILL: Record<PantryLevel, number> = { full: 3, half: 2, low: 1 };

function shortDay(day: string, today: string): string {
  return formatDueLabel(day, today);
}

function dateLine(item: PantryItem, today: string, batches: number): string {
  const parts: string[] = [];
  const { dates } = item;
  if (dates.thawed) parts.push(`thawed ${shortDay(dates.thawed, today)}`);
  else if (dates.frozen) parts.push(`frozen ${shortDay(dates.frozen, today)}`);
  else if (dates.opened) parts.push(`opened ${shortDay(dates.opened, today)}`);
  else if (dates.bought) parts.push(`bought ${shortDay(dates.bought, today)}`);
  if (dates.exp && !dates.opened) parts.push(`exp ${shortDay(dates.exp, today)}`);
  if (batches > 1) parts.push(`${batches} batches`);
  return parts.join(" · ");
}

function totalCount(batches: PantryItem[]): number | null {
  if (!batches.every((batch) => batch.amount.kind === "count")) return null;
  return batches.reduce((sum, batch) => sum + (batch.amount.kind === "count" ? batch.amount.count : 0), 0);
}

function LevelGauge({ level }: { level: PantryLevel }) {
  const fill = LEVEL_FILL[level];
  return (
    <span className={cn("vault-pantry-gauge", level === "low" && "vault-pantry-gauge--low")} aria-hidden="true">
      {[1, 2, 3].map((bar) => (
        <span key={bar} className={cn("vault-pantry-gauge-bar", bar <= fill && "is-filled")} />
      ))}
    </span>
  );
}

export default function PantryBlock({ ctx, attributes, body, editBody }: BlockProps) {
  const [today, setToday] = useState(() => todayDayKey());
  const [context, setContext] = useState<WidgetContext | null>(null);
  // Outside the editor (Read mode, where blocks get `canEdit: false`) someone
  // who may edit the kitchen still changes stock: through an action that checks
  // access itself, shown at once and kept until the page catches up.
  const remote = !editBody && ctx.enabled && ctx.surface === "workspace" && Boolean(ctx.documentId) && Boolean(context?.self?.canEdit);
  const [local, setLocal] = useState<{ base: string; body: string } | null>(null);
  const shown = local && local.base === (body ?? "") ? local.body : body ?? "";
  // What the next Read-mode change applies to: set at once by each change,
  // and kept in step with renders (a newer page version replaces it).
  const shownRef = useRef(shown);
  useEffect(() => {
    shownRef.current = shown;
  }, [shown]);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const pantry = useMemo(() => parsePantry(shown), [shown]);
  const editable = Boolean(editBody) || remote;
  const [tab, setTab] = useState<string>("All");
  const [query, setQuery] = useState("");
  // The open item, by line and name: its text changes with every edit made
  // from the dialog, and a move changes its line, so neither alone is stable.
  const [selected, setSelected] = useState<{ line: number; name: string } | null>(null);
  const [mode, setMode] = useState<null | "shop" | "triage" | "paste">(null);
  const [pasted, setPasted] = useState("");
  const [showOut, setShowOut] = useState(false);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);
  const toastTimer = useRef<number | null>(null);

  const loadContext = useExtensionAction(ctx, "vault.kitchen.widgetContext");
  const setCurrent = useExtensionAction(ctx, "vault.kitchen.setCurrentKitchen");
  const moveToKitchen = useExtensionAction(ctx, "vault.kitchen.moveToKitchen");
  const editPantry = useExtensionAction(ctx, "vault.kitchen.editPantry");
  const restoreKitchen = useExtensionAction(ctx, "vault.kitchen.restoreKitchen");
  const logWaste = useExtensionAction(ctx, "vault.kitchen.logWaste");

  // The date rolls over at midnight for a page left open.
  useEffect(() => {
    const timer = window.setInterval(() => setToday(todayDayKey()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!ctx.enabled || !ctx.documentId) return;
    let cancelled = false;
    void loadContext({ documentId: ctx.documentId, index: 0 }).then((outcome) => {
      if (!cancelled && outcome.ok) setContext(outcome.data as WidgetContext);
    });
    return () => {
      cancelled = true;
    };
  }, [ctx.enabled, ctx.documentId, loadContext]);

  useEffect(() => () => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
  }, []);

  const say = useCallback((text: string, undo?: () => void) => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    setToast({ text, undo });
    toastTimer.current = window.setTimeout(() => setToast(null), 4500);
  }, []);

  /** Applies ops to the body the editor holds now; the toast can undo them. */
  function run(ops: PantryOp[], message?: string, onUndo?: () => void) {
    if (!editBody) {
      if (remote) runRemote(ops, message, onUndo);
      return;
    }
    const edit = editBody;
    let before: string | null = null;
    let after: string | null = null;
    edit((current) => {
      before = current;
      after = ops.reduce((text, op) => applyPantryOp(text, op), current);
      return after;
    });
    if (message) {
      say(message, () => {
        edit((current) => (current === after && before !== null ? before : current));
        setToast(null);
        onUndo?.();
      });
    }
  }

  /**
   * Read mode: the change shows at once, the server applies the same ops to
   * the pantry as it is now (in order, one at a time), and Undo puts back
   * what the server saw before, if nothing has changed it since.
   */
  function runRemote(ops: PantryOp[], message?: string, onUndo?: () => void) {
    if (!ctx.documentId) return;
    const documentId = ctx.documentId;
    const base = body ?? "";
    const before = shownRef.current;
    const after = ops.reduce((text, op) => applyPantryOp(text, op), before);
    if (after === before) return;
    shownRef.current = after;
    setLocal({ base, body: after });
    const saved = queue.current.then(() => editPantry({ documentId, index: 0, ops }));
    queue.current = saved.then((outcome) => {
      if (!outcome.ok) {
        say(outcome.error);
        setLocal(null);
      }
      window.dispatchEvent(new Event(KITCHEN_CHANGED));
    });
    if (!message) return;
    say(message, () => {
      setToast(null);
      onUndo?.();
      shownRef.current = before;
      setLocal({ base, body: before });
      queue.current = saved.then(async (outcome) => {
        const data = outcome.ok ? (outcome.data as { kitchen: string; before: string; after: string } | null) : null;
        if (!data) return;
        const undone = await restoreKitchen(data);
        if (!undone.ok) {
          say(undone.error);
          setLocal(null);
        }
        window.dispatchEvent(new Event(KITCHEN_CHANGED));
      });
    });
  }

  const name = attributes.name?.trim() || context?.self?.name || "Pantry";
  const locations = pantry.locations.map((location) => location.name);
  const live = pantry.items.filter((item) => !item.out);
  const outItems = pantry.items.filter((item) => item.out);
  const buyItems = pantry.items.filter((item) => item.buy);

  const lifeRules = useMemo(() => withUserRules(context?.shelfLife), [context?.shelfLife]);
  const rowsFor = useCallback(
    (items: PantryItem[]): Row[] =>
      groupBatches(items).map((batches) => ({
        key: `${batches[0].line}:${batches[0].raw}`,
        batches,
        first: batches[0],
        freshness: freshnessOf(batches[0], today, lifeRules),
      })),
    [today, lifeRules],
  );

  const quickAdd = useMemo(
    () => (query.trim() ? parseQuickAdd(query, today, { locations, items: pantry.items }) : []),
    // `locations` is derived from `pantry`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [query, today, pantry],
  );
  const filterKey = quickAdd.length === 1 ? normalizeName(quickAdd[0].draft.name) : normalizeName(query);
  const visible = live.filter(
    (item) =>
      (tab === "All" || item.location === tab) &&
      (!filterKey || normalizeName(item.name).includes(filterKey) || item.members?.some((m) => normalizeName(m).includes(filterKey))),
  );
  const sections = (locations.length ? locations : [null]).map((location) => ({
    location,
    rows: rowsFor(visible.filter((item) => item.location === location)),
  }));
  const unplaced = visible.filter((item) => item.location !== null && !locations.includes(item.location));
  if (unplaced.length) sections.push({ location: null, rows: rowsFor(unplaced) });

  const urgent = rowsFor(live)
    .filter((row) => isUrgent(row.freshness.state))
    .sort((a, b) => urgencyRank(a.freshness) - urgencyRank(b.freshness));
  const undated = live.filter((item) => Object.keys(item.dates).length === 0 && !item.members);
  const freezer = locations.find((location) => storageOf(location) === "freezer") ?? "Freezer";
  const isCurrent = context?.self && context.current === context.self.id;

  const elsewhereOf = (itemName: string) => {
    const key = normalizeName(itemName);
    return (context?.kitchens ?? []).filter((kitchen) => kitchen.items.some((entry) => normalizeName(entry) === key));
  };

  const addFromQuery = () => {
    if (!quickAdd.length) return;
    const ops: PantryOp[] = quickAdd.map((entry) => {
      const outMatch = pantry.items.find((item) => item.out && normalizeName(item.name) === normalizeName(entry.draft.name));
      return outMatch
        ? { op: "restock", ref: refOf(outMatch), today, bought: entry.draft.dates.bought }
        : { op: "add", location: entry.location, drafts: [entry.draft] };
    });
    run(ops, quickAdd.length === 1 ? `Added ${quickAdd[0].draft.name} to ${quickAdd[0].location}` : `Added ${quickAdd.length} items`);
    setQuery("");
  };

  const onQueryKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && editable) {
      event.preventDefault();
      addFromQuery();
    } else if (event.key === "Escape") {
      setQuery("");
    }
  };

  const selectedItem = selected
    ? pantry.items.find((item) => item.line === selected.line && item.name === selected.name) ??
      pantry.items.find((item) => item.name === selected.name) ??
      null
    : null;
  const select = (item: PantryItem) => setSelected({ line: item.line, name: item.name });
  /** Out, and into the waste log (taken back by Undo). */
  const toss = (item: PantryItem) => {
    const entry = { day: today, name: item.name, kitchen: name };
    const changed = () => window.dispatchEvent(new Event(KITCHEN_CHANGED));
    run([{ op: "out", ref: refOf(item) }], `Tossed ${item.name}`, () => void logWaste({ entries: [entry], undo: true }).then(changed));
    void logWaste({ entries: [entry] }).then(changed);
  };

  const openPaste = (text = "") => {
    setPasted(text);
    setMode("paste");
  };

  const counts = `${live.length} items · ${urgent.length} to use soon · ${buyItems.length} to buy`;

  return (
    <section className="vault-pantry" aria-label={name}>
      <header className="vault-pantry-header">
        <div className="vault-pantry-title-row">
          <h3 className="vault-pantry-title">{name}</h3>
          {context?.self ? (
            isCurrent ? (
              <span className="vault-pantry-here">
                <span className="vault-pantry-here-dot" aria-hidden="true" />
                You&apos;re here
              </span>
            ) : (
              <button
                type="button"
                className="vault-pantry-chip"
                onClick={() => {
                  void setCurrent({ kitchen: context.self?.id }).then((outcome) => {
                    if (outcome.ok) setContext((value) => (value ? { ...value, current: value.self?.id ?? null } : value));
                  });
                }}
              >
                I&apos;m here now
              </button>
            )
          ) : null}
        </div>
        <p className="vault-pantry-counts">{counts}</p>
        {editable && undated.length > 0 ? (
          <button type="button" className="vault-pantry-chip vault-pantry-chip--dashed" onClick={() => setMode("triage")}>
            {undated.length} {undated.length === 1 ? "item has" : "items have"} no date · <u>Sort them</u>
          </button>
        ) : null}
      </header>

      {urgent.length > 0 && !query ? (
        <div className="vault-pantry-rail-wrap">
          <p className="vault-pantry-eyebrow vault-pantry-eyebrow--soon">Use soon</p>
          <ul className="vault-pantry-rail">
            {urgent.map((row) => (
              <li key={row.key} className="vault-pantry-card">
                <button type="button" className="vault-pantry-card-main" onClick={() => select(row.first)}>
                  <Ring freshness={row.freshness} />
                  <span className="vault-pantry-card-name">{row.first.name}</span>
                </button>
                <span className={cn("vault-pantry-state", `vault-pantry-state--${row.freshness.state}`)}>
                  {freshnessLabel(row.freshness)}
                </span>
                {editable ? (
                  <span className="vault-pantry-card-actions">
                    <button type="button" onClick={() => run([{ op: "out", ref: refOf(row.first) }], `${row.first.name} used up`)}>
                      Used
                    </button>
                    {storageOf(row.first.location) !== "freezer" && row.freshness.state !== "past" ? (
                      <button
                        type="button"
                        aria-label={`Freeze ${row.first.name}`}
                        onClick={() => run([{ op: "move", ref: refOf(row.first), location: freezer, today }], `${row.first.name} frozen · its clock is paused`)}
                      >
                        <Snowflake aria-hidden="true" />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      aria-label={`Toss ${row.first.name}`}
                      onClick={() => toss(row.first)}
                    >
                      <Trash2 aria-hidden="true" />
                    </button>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {locations.length > 1 ? (
        <div className="vault-pantry-tabs" role="tablist" aria-label="Locations">
          {["All", ...locations].map((location) => (
            <button
              key={location}
              type="button"
              role="tab"
              aria-selected={tab === location}
              className={cn("vault-pantry-tab", tab === location && "is-active")}
              onClick={() => setTab(location)}
            >
              {location}{" "}
              <span className="vault-pantry-tab-count">
                {location === "All" ? live.length : live.filter((item) => item.location === location).length}
              </span>
            </button>
          ))}
        </div>
      ) : null}

      <div className={cn("vault-pantry-sections", tab === "All" && "is-all")}>
        {sections
          .filter((section) => section.rows.length > 0 || (!query && tab !== "All" && section.location === tab))
          .map((section) => (
            <div key={section.location ?? "_"} className="vault-pantry-section">
              {section.location ? (
                <p className="vault-pantry-eyebrow">
                  <span>{section.location}</span>
                  <span>{section.rows.length}</span>
                </p>
              ) : null}
              <ul className="vault-pantry-list">
                {section.rows.map((row) => (
                  <PantryRow
                    key={row.key}
                    row={row}
                    today={today}
                    editable={editable}
                    onOpen={() => select(row.first)}
                    onOp={run}
                  />
                ))}
              </ul>
            </div>
          ))}
        {visible.length === 0 && !query ? (
          <p className="vault-pantry-empty">
            {editable ? (
              <>
                Nothing here yet. Type below to add what you have, or{" "}
                <button type="button" className="vault-pantry-link" onClick={() => openPaste()}>
                  paste a list
                </button>
                .
              </>
            ) : (
              "Nothing in stock."
            )}
          </p>
        ) : null}
      </div>

      {outItems.length > 0 && !query ? (
        <div className="vault-pantry-out">
          <button type="button" className="vault-pantry-eyebrow vault-pantry-out-toggle" aria-expanded={showOut} onClick={() => setShowOut((value) => !value)}>
            <span>Out · {outItems.length}</span>
            <span aria-hidden="true">{showOut ? "−" : "+"}</span>
          </button>
          {showOut ? (
            <ul className="vault-pantry-list">
              {outItems.map((item) => {
                const others = elsewhereOf(item.name);
                return (
                  <li key={`${item.line}:${item.raw}`} className="vault-pantry-row is-out">
                    <button type="button" className="vault-pantry-row-main" onClick={() => select(item)}>
                      <span className="vault-pantry-row-text">
                        <span className="vault-pantry-row-name">{item.name}</span>
                        <span className="vault-pantry-row-sub vault-pantry-hint">
                          {others.length ? `Have some at ${others.map((kitchen) => kitchen.name).join(", ")}` : item.buy ? "On the list" : ""}
                        </span>
                      </span>
                    </button>
                    {editable ? (
                      <>
                        <button
                          type="button"
                          className={cn("vault-pantry-icon-button", item.buy && "is-on")}
                          aria-pressed={item.buy}
                          aria-label={item.buy ? `Take ${item.name} off the list` : `Put ${item.name} on the list`}
                          onClick={() => run([{ op: "setBuy", ref: refOf(item), buy: !item.buy }])}
                        >
                          <ShoppingCart aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="vault-pantry-button"
                          onClick={() => run([{ op: "restock", ref: refOf(item), today }], `${item.name} restocked`)}
                        >
                          Restock
                        </button>
                      </>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null}

      {editable ? (
        <div className="vault-pantry-bar">
          {quickAdd.length > 0 ? (
            <div className="vault-pantry-preview" role="status">
              <p className="vault-pantry-preview-title">
                {quickAdd.length === 1 && quickAdd[0].existing ? "You have some already. Add a new batch?" : `Add to ${name}`}
              </p>
              {quickAdd.map((entry, index) => (
                <p key={index} className="vault-pantry-preview-line">
                  <strong>{entry.draft.name}</strong>
                  {entry.draft.amount.kind !== "none" ? <span className="vault-pantry-pill">{amountText(entry.draft.amount)}</span> : null}
                  <span className="vault-pantry-pill">{entry.location}</span>
                  <span className="vault-pantry-pill">
                    bought {entry.draft.dates.bought === today ? "today" : shortDay(entry.draft.dates.bought ?? today, today)}
                  </span>
                  {entry.draft.dates.exp ? <span className="vault-pantry-pill">exp {shortDay(entry.draft.dates.exp, today)}</span> : null}
                </p>
              ))}
              <button type="button" className="vault-pantry-primary" onClick={addFromQuery}>
                {quickAdd.length > 1 ? `Add ${quickAdd.length} items` : quickAdd[0].existing ? "Add as a new batch" : "Add"}
              </button>
            </div>
          ) : null}
          <div className="vault-pantry-bar-row">
            <label className="vault-pantry-search">
              <Search aria-hidden="true" />
              <span className="sr-only">Find or add</span>
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={onQueryKey}
                onPaste={(event) => {
                  // A whole list goes to the paste sheet, where each line can be checked.
                  const text = event.clipboardData.getData("text");
                  if (!text.trim().includes("\n")) return;
                  event.preventDefault();
                  openPaste(text);
                }}
                placeholder="Find or add… e.g. 12 eggs exp dec 20"
                enterKeyHint="done"
                autoComplete="off"
              />
              {query ? (
                <button type="button" className="vault-pantry-clear" aria-label="Clear" onClick={() => setQuery("")}>
                  <X aria-hidden="true" />
                </button>
              ) : null}
            </label>
            <button
              type="button"
              className="vault-pantry-icon-button"
              aria-label="Paste a list"
              title="Paste a list"
              onClick={() => openPaste()}
            >
              <ClipboardList aria-hidden="true" />
            </button>
            <button
              type="button"
              className="vault-pantry-icon-button vault-pantry-cart"
              aria-label={`Shopping list, ${buyItems.length} items`}
              onClick={() => setMode("shop")}
            >
              <ShoppingCart aria-hidden="true" />
              {buyItems.length ? <span className="vault-pantry-badge">{buyItems.length}</span> : null}
            </button>
          </div>
        </div>
      ) : null}

      {toast ? (
        <div className="vault-pantry-toast" role="status">
          <span>{toast.text}</span>
          {toast.undo ? (
            <button type="button" onClick={toast.undo}>
              Undo
            </button>
          ) : null}
        </div>
      ) : null}

      <ItemDialog
        item={selectedItem}
        today={today}
        lifeRules={lifeRules}
        locations={locations}
        editable={editable}
        otherKitchens={(context?.kitchens ?? []).filter((kitchen) => kitchen.canEdit)}
        onClose={() => setSelected(null)}
        onOp={(op, message) => run([op], message)}
        onToss={() => selectedItem && toss(selectedItem)}
        onMove={(kitchen) => {
          if (!selectedItem || !ctx.documentId) return;
          const item = selectedItem;
          setSelected(null);
          void moveToKitchen({ documentId: ctx.documentId, index: 0, ref: refOf(item), toKitchen: kitchen.id }).then((outcome) =>
            say(outcome.ok ? `${item.name} moved to ${kitchen.name}` : outcome.error),
          );
        }}
      />

      <ShoppingDialog
        open={mode === "shop"}
        name={name}
        items={buyItems}
        today={today}
        editable={editable}
        elsewhereOf={elsewhereOf}
        onClose={() => setMode(null)}
        onAdd={(text) => {
          const [entry] = parseQuickAdd(text, today, { locations, items: pantry.items });
          if (!entry) return;
          const known = pantry.items.find((item) => normalizeName(item.name) === normalizeName(entry.draft.name));
          run([
            known
              ? { op: "setBuy", ref: refOf(known), buy: true }
              : { op: "add", location: entry.location, drafts: [{ ...entry.draft, out: true, buy: true, dates: {}, amount: { kind: "none" } }] },
          ]);
        }}
        onPutAway={(refs, bought) => {
          run(
            refs.map((ref) => ({ op: "restock", ref, today, bought })),
            `${refs.length} put away · bought ${bought === today ? "today" : shortDay(bought, today).toLowerCase()}`,
          );
          setMode(null);
        }}
      />

      <PasteDialog
        open={mode === "paste"}
        initialText={pasted}
        kitchen={{ name, locations, items: pantry.items }}
        today={today}
        onClose={() => setMode(null)}
        onSave={(ops, count, dated) => {
          run(ops, `Added ${count} ${count === 1 ? "item" : "items"}`);
          // Stock that came in earlier goes straight to dating.
          setMode(dated ? null : "triage");
        }}
      />

      <TriageDialog
        open={mode === "triage"}
        items={undated}
        today={today}
        onClose={() => setMode(null)}
        onDate={(item, dates) => run([{ op: "setDates", ref: refOf(item), dates }])}
      />
    </section>
  );
}

function amountText(amount: PantryItem["amount"]): string {
  switch (amount.kind) {
    case "count":
      return amount.size ? `${amount.count} × ${amount.size.value} ${amount.size.unit}` : String(amount.count);
    case "measure":
      return `${amount.value} ${amount.unit}`;
    case "level":
      return LEVEL_LABEL[amount.level];
    case "none":
      return "";
  }
}

function PantryRow({
  row,
  today,
  editable,
  onOpen,
  onOp,
}: {
  row: Row;
  today: string;
  editable: boolean;
  onOpen: () => void;
  onOp: (ops: PantryOp[], message?: string) => void;
}) {
  const { first, batches, freshness } = row;
  const label = freshnessLabel(freshness);
  const urgent = isUrgent(freshness.state);
  const dates = dateLine(first, today, batches.length);
  const count = totalCount(batches);
  const newest = batches[batches.length - 1];

  return (
    <li className="vault-pantry-row">
      <button type="button" className="vault-pantry-row-main" onClick={onOpen}>
        <Ring freshness={freshness} />
        <span className="vault-pantry-row-text">
          <span className="vault-pantry-row-name">{first.name}</span>
          <span className="vault-pantry-row-sub">
            {first.members ? first.members.join(" · ") : dates || (freshness.state === "none" ? "no date" : "")}
            {label ? (
              <>
                {dates ? " · " : ""}
                <span className={cn(urgent && "vault-pantry-state", urgent && `vault-pantry-state--${freshness.state}`)}>{label}</span>
              </>
            ) : null}
            {first.note ? ` · ${first.note}` : ""}
          </span>
        </span>
      </button>
      {first.amount.kind === "count" && count !== null ? (
        editable ? (
          <span className="vault-pantry-stepper">
            <button
              type="button"
              aria-label={`One less ${first.name}`}
              onClick={() => onOp([{ op: "use", ref: refOf(first) }], first.amount.kind === "count" && first.amount.count <= 1 && batches.length === 1 ? `${first.name} used up` : undefined)}
            >
              <Minus aria-hidden="true" />
            </button>
            <span className="vault-pantry-stepper-value">{count}</span>
            <button type="button" aria-label={`One more ${first.name}`} onClick={() => onOp([{ op: "more", ref: refOf(newest) }])}>
              <Plus aria-hidden="true" />
            </button>
          </span>
        ) : (
          <span className="vault-pantry-amount">{count}</span>
        )
      ) : first.amount.kind === "level" ? (
        <button
          type="button"
          className="vault-pantry-level"
          disabled={!editable}
          aria-label={`${first.name}: ${LEVEL_LABEL[first.amount.level]}${editable ? ", tap for less" : ""}`}
          onClick={() => onOp([{ op: "use", ref: refOf(first) }], first.amount.kind === "level" && first.amount.level === "low" ? `${first.name} used up` : undefined)}
        >
          <LevelGauge level={first.amount.level} />
          <span>{LEVEL_LABEL[first.amount.level]}</span>
        </button>
      ) : first.amount.kind === "measure" ? (
        <button type="button" className="vault-pantry-amount vault-pantry-amount--button" onClick={onOpen}>
          {amountText(first.amount)}
        </button>
      ) : (
        <button type="button" className="vault-pantry-amount vault-pantry-amount--button vault-pantry-amount--quiet" onClick={onOpen}>
          Have
        </button>
      )}
    </li>
  );
}

function DateField({
  label,
  value,
  today,
  direction,
  chips,
  editable,
  onChange,
}: {
  label: string;
  value: string | undefined;
  today: string;
  direction: "past" | "future";
  chips: Array<{ label: string; day: string }>;
  editable: boolean;
  onChange: (day: string | undefined) => void;
}) {
  const [text, setText] = useState("");
  const parsed = text.trim() ? parseNaturalDate(text, today, { direction }) : null;
  return (
    <div className="vault-pantry-date">
      <span className="vault-pantry-date-label">{label}</span>
      <span className="vault-pantry-date-value">{value ? formatDueLabel(value, today) : "—"}</span>
      {editable ? (
        <span className="vault-pantry-date-actions">
          {chips.map((chip) => (
            <button key={chip.label} type="button" className="vault-pantry-chip" onClick={() => onChange(chip.day)}>
              {chip.label}
            </button>
          ))}
          <input
            className="vault-pantry-date-input"
            value={text}
            aria-label={`${label}: type a date`}
            placeholder={direction === "past" ? "e.g. last fri" : "e.g. dec 20"}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && parsed) {
                onChange(parsed.day);
                setText("");
              }
            }}
          />
          {value ? (
            <button type="button" className="vault-pantry-chip" aria-label={`Clear ${label}`} onClick={() => onChange(undefined)}>
              <X aria-hidden="true" />
            </button>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

function ItemDialog({
  item,
  today,
  lifeRules,
  locations,
  editable,
  otherKitchens,
  onClose,
  onOp,
  onToss,
  onMove,
}: {
  item: PantryItem | null;
  today: string;
  lifeRules: readonly ShelfLifeRule[];
  locations: string[];
  editable: boolean;
  otherKitchens: OtherKitchen[];
  onClose: () => void;
  onOp: (op: PantryOp, message?: string) => void;
  onToss: () => void;
  onMove: (kitchen: OtherKitchen) => void;
}) {
  const freshness = item ? freshnessOf(item, today, lifeRules) : null;
  const ref = item ? refOf(item) : null;
  const yesterday = addDaysToDayKey(today, -1);

  return (
    <Dialog open={item !== null} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className={SHEET}>
        {item && ref && freshness ? (
          <>
            <div className="vault-pantry-dialog-head">
              <DialogTitle className={TITLE}>{item.name}</DialogTitle>
              <DialogDescription className={cn("vault-pantry-state", `vault-pantry-state--${freshness.state}`)}>
                {item.out
                  ? "Out"
                  : freshness.state === "none"
                    ? "No date yet"
                    : freshness.state === "fresh" && freshness.useBy
                      ? `Good until ${formatDueLabel(freshness.useBy, today)}${freshness.estimated ? " (estimate)" : ""}`
                      : freshnessLabel(freshness)}
              </DialogDescription>
            </div>

            {locations.length > 1 ? (
              <div className="vault-pantry-segment" role="group" aria-label="Location">
                {locations.map((location) => (
                  <button
                    key={location}
                    type="button"
                    disabled={!editable}
                    aria-pressed={item.location === location}
                    className={cn(item.location === location && "is-active")}
                    onClick={() =>
                      onOp(
                        { op: "move", ref, location, today },
                        storageOf(location) === "freezer" ? `Frozen · its clock is paused` : `Moved to ${location}`,
                      )
                    }
                  >
                    {location}
                  </button>
                ))}
              </div>
            ) : null}

            {editable && !item.out ? (
              <div className="vault-pantry-dialog-group">
                <p className="vault-pantry-dialog-label">Amount</p>
                <div className="vault-pantry-chips">
                  {item.amount.kind === "count" ? (
                    <>
                      <button type="button" className="vault-pantry-chip" onClick={() => onOp({ op: "use", ref })}>
                        − 1
                      </button>
                      <span className="vault-pantry-chip is-active">{amountText(item.amount)}</span>
                      <button type="button" className="vault-pantry-chip" onClick={() => onOp({ op: "more", ref })}>
                        + 1
                      </button>
                    </>
                  ) : item.amount.kind === "measure" ? (
                    <>
                      <span className="vault-pantry-chip is-active">{amountText(item.amount)}</span>
                      {[100, 250].map((by) => (
                        <button key={by} type="button" className="vault-pantry-chip" onClick={() => onOp({ op: "use", ref, by })}>
                          Used {by} {item.amount.kind === "measure" ? item.amount.unit : ""}
                        </button>
                      ))}
                      <button type="button" className="vault-pantry-chip" onClick={() => onOp({ op: "use", ref })}>
                        Half left
                      </button>
                    </>
                  ) : (
                    (["full", "half", "low"] as const).map((level) => (
                      <button
                        key={level}
                        type="button"
                        className={cn("vault-pantry-chip", item.amount.kind === "level" && item.amount.level === level && "is-active")}
                        onClick={() => onOp({ op: "setAmount", ref, amount: { kind: "level", level } })}
                      >
                        {LEVEL_LABEL[level]}
                      </button>
                    ))
                  )}
                </div>
              </div>
            ) : null}

            <div className="vault-pantry-dates">
              <DateField
                label={storageOf(item.location) === "freezer" ? "Frozen" : "Bought"}
                value={storageOf(item.location) === "freezer" ? item.dates.frozen ?? item.dates.bought : item.dates.bought}
                today={today}
                direction="past"
                editable={editable}
                chips={[
                  { label: "Today", day: today },
                  { label: "Yesterday", day: yesterday },
                ]}
                onChange={(day) =>
                  onOp({ op: "setDates", ref, dates: storageOf(item.location) === "freezer" ? { frozen: day } : { bought: day } })
                }
              />
              <DateField
                label="Opened"
                value={item.dates.opened}
                today={today}
                direction="past"
                editable={editable}
                chips={item.dates.opened ? [] : [{ label: "Today", day: today }]}
                onChange={(day) => onOp({ op: "setDates", ref, dates: { opened: day } }, day ? "Marked opened · new estimate" : undefined)}
              />
              <DateField
                label="Expires"
                value={item.dates.exp}
                today={today}
                direction="future"
                editable={editable}
                chips={[]}
                onChange={(day) => onOp({ op: "setDates", ref, dates: { exp: day } })}
              />
            </div>

            {item.note ? <p className="vault-pantry-note">{item.note}</p> : null}

            {editable ? (
              <div className="vault-pantry-dialog-actions">
                {item.out ? (
                  <button type="button" className="vault-pantry-primary" onClick={() => { onOp({ op: "restock", ref, today }, `${item.name} restocked`); onClose(); }}>
                    Restock
                  </button>
                ) : (
                  <button type="button" className="vault-pantry-primary" onClick={() => { onOp({ op: "out", ref }, `${item.name} used up`); onClose(); }}>
                    Used up
                  </button>
                )}
                {!item.out ? (
                  <button type="button" className="vault-pantry-button" onClick={() => { onToss(); onClose(); }}>
                    Tossed
                  </button>
                ) : null}
                <button type="button" className="vault-pantry-button" onClick={() => onOp({ op: "setBuy", ref, buy: !item.buy })}>
                  {item.buy ? (
                    <>
                      <Check aria-hidden="true" /> On the list
                    </>
                  ) : (
                    "Add to list"
                  )}
                </button>
                {otherKitchens.map((kitchen) => (
                  <button key={kitchen.id} type="button" className="vault-pantry-button" onClick={() => onMove(kitchen)}>
                    Move to {kitchen.name}
                  </button>
                ))}
                <button type="button" className="vault-pantry-button vault-pantry-button--danger" onClick={() => { onOp({ op: "remove", ref }, `Removed ${item.name}`); onClose(); }}>
                  Remove line
                </button>
              </div>
            ) : null}
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function ShoppingDialog({
  open,
  name,
  items,
  today,
  editable,
  elsewhereOf,
  onClose,
  onAdd,
  onPutAway,
}: {
  open: boolean;
  name: string;
  items: PantryItem[];
  today: string;
  editable: boolean;
  elsewhereOf: (name: string) => OtherKitchen[];
  onClose: () => void;
  onAdd: (text: string) => void;
  onPutAway: (refs: ItemRef[], bought: string) => void;
}) {
  const [ticked, setTicked] = useState<Set<string>>(() => new Set());
  const [offset, setOffset] = useState(0);
  const [text, setText] = useState("");
  const keyOf = (item: PantryItem) => `${item.line}:${item.raw}`;
  const chosen = items.filter((item) => ticked.has(keyOf(item)));
  const byLocation = new Map<string, PantryItem[]>();
  for (const item of items) {
    const location = item.location ?? "Other";
    byLocation.set(location, [...(byLocation.get(location) ?? []), item]);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setTicked(new Set());
          onClose();
        }
      }}
    >
      <DialogContent className={cn(SHEET, "vault-pantry-dialog--tall")}>
        <div className="vault-pantry-dialog-head">
          <DialogDescription>Shopping for</DialogDescription>
          <DialogTitle className={TITLE}>{name}</DialogTitle>
        </div>
        <div className="vault-pantry-shop">
          {items.length === 0 ? <p className="vault-pantry-empty">The list is empty.</p> : null}
          {[...byLocation].map(([location, entries]) => (
            <div key={location}>
              <p className="vault-pantry-eyebrow">{location}</p>
              <ul className="vault-pantry-list">
                {entries.map((item) => {
                  const on = ticked.has(keyOf(item));
                  const others = elsewhereOf(item.name);
                  return (
                    <li key={keyOf(item)}>
                      <button
                        type="button"
                        className={cn("vault-pantry-shop-row", on && "is-on")}
                        aria-pressed={on}
                        onClick={() =>
                          setTicked((value) => {
                            const next = new Set(value);
                            if (next.has(keyOf(item))) next.delete(keyOf(item));
                            else next.add(keyOf(item));
                            return next;
                          })
                        }
                      >
                        <span className="vault-pantry-check" aria-hidden="true">
                          {on ? <Check /> : null}
                        </span>
                        <span className="vault-pantry-row-text">
                          <span className="vault-pantry-row-name">{item.name}</span>
                          {others.length ? (
                            <span className="vault-pantry-row-sub vault-pantry-hint">Have some at {others.map((k) => k.name).join(", ")}</span>
                          ) : null}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          {editable ? (
            <label className="vault-pantry-search vault-pantry-search--dashed">
              <Plus aria-hidden="true" />
              <span className="sr-only">Add to the list</span>
              <input
                value={text}
                placeholder="Add to the list…"
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && text.trim()) {
                    onAdd(text.trim());
                    setText("");
                  }
                }}
              />
            </label>
          ) : null}
        </div>
        {editable ? (
          <div className="vault-pantry-shop-footer">
            <div className="vault-pantry-chips" role="group" aria-label="Bought">
              <span className="vault-pantry-dialog-label">Bought</span>
              {["Today", "Yesterday", "2 days ago"].map((label, index) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={offset === index}
                  className={cn("vault-pantry-chip", offset === index && "is-active")}
                  onClick={() => setOffset(index)}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="vault-pantry-primary"
              disabled={chosen.length === 0}
              onClick={() => {
                onPutAway(chosen.map(refOf), addDaysToDayKey(today, -offset));
                setTicked(new Set());
              }}
            >
              {chosen.length ? `Put away ${chosen.length} ${chosen.length === 1 ? "item" : "items"}` : "Tick what you bought"}
            </button>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function TriageDialog({
  open,
  items,
  today,
  onClose,
  onDate,
}: {
  open: boolean;
  items: PantryItem[];
  today: string;
  onClose: () => void;
  onDate: (item: PantryItem, dates: PantryItem["dates"]) => void;
}) {
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set());
  const queue = items.filter((item) => !skipped.has(item.raw));
  const card = queue[0] ?? null;
  const bought = (days: number) => card && onDate(card, { bought: addDaysToDayKey(today, -days) });

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent className={SHEET}>
        {card ? (
          <>
            <div className="vault-pantry-dialog-head">
              <DialogDescription>
                {queue.length} left without a date · {card.location ?? "Pantry"}
              </DialogDescription>
              <DialogTitle className={cn(TITLE, "text-[2.2rem]")}>{card.name}</DialogTitle>
              <p className="vault-pantry-dialog-label">When did this come in?</p>
            </div>
            <div className="vault-pantry-triage">
              <button type="button" className="vault-pantry-button" onClick={() => bought(3)}>
                This week
              </button>
              <button type="button" className="vault-pantry-button" onClick={() => bought(21)}>
                A few weeks ago
              </button>
              <button type="button" className="vault-pantry-button" onClick={() => bought(45)}>
                A month or more
              </button>
              <button type="button" className="vault-pantry-button vault-pantry-button--quiet" onClick={() => setSkipped((value) => new Set(value).add(card.raw))}>
                Skip
              </button>
            </div>
            <label className="vault-pantry-printed">
              It has a printed date
              <input
                type="date"
                min={addDaysToDayKey(today, -400)}
                onChange={(event) => {
                  if (event.target.value) onDate(card, { exp: event.target.value });
                }}
              />
            </label>
          </>
        ) : (
          <div className="vault-pantry-dialog-head">
            <DialogTitle className={TITLE}>Everything has a date</DialogTitle>
            <DialogDescription>Rings fill in for every item now. New things get today&apos;s date on their own.</DialogDescription>
            <button type="button" className="vault-pantry-primary" onClick={onClose}>
              Back to the kitchen
            </button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
