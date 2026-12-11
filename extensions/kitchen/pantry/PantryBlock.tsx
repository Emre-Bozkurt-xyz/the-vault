"use client";

import { ShoppingCart, Snowflake, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { BlockProps } from "@/lib/extension-api";
import { todayDayKey } from "@/lib/extension-api/dates";
import { showToast, useExtensionAction } from "@/lib/extension-api/react";
import { cn } from "@/lib/utils";

import {
  KITCHEN_CHANGED,
  freshnessLabel,
  freshnessOf,
  isUrgent,
  storageOf,
  urgencyRank,
  withUserRules,
} from "../lib/freshness";
import { applyPantryOp, refOf, type PantryOp } from "../lib/ops";
import { groupBatches, normalizeName, parsePantry, type PantryItem } from "../lib/pantry";
import { parseQuickAdd } from "../lib/quick-add";
import { Ring } from "../Ring";
import { dayWords, plural, WORDS } from "../ui/words";
import { ItemSheet } from "./ItemSheet";
import { PantryDock } from "./PantryDock";
import { PantryRow } from "./PantryRow";
import { PasteSheet } from "./PasteSheet";
import type { PantryRowModel, WidgetContext } from "./shared";
import { ShoppingSheet } from "./ShoppingSheet";
import { TriageSheet } from "./TriageSheet";

/**
 * The `:::pantry` widget (docs/32_KITCHEN_PLAN.md §5, docs/33_KITCHEN_POLISH_PLAN.md):
 * the list, with the dock, the sheets and every write. In Live mode writes go
 * through `editBody`; in Read mode, for someone who may edit the kitchen,
 * through the `editPantry` action. Every write with a message shows the host
 * toast with Undo.
 */
export default function PantryBlock({ ctx, attributes, body, editBody }: BlockProps) {
  const rootRef = useRef<HTMLElement | null>(null);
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
  // from the sheet, and a move changes its line, so neither alone is stable.
  const [selected, setSelected] = useState<{ line: number; name: string } | null>(null);
  const [mode, setMode] = useState<null | "shop" | "triage" | "paste">(null);
  const [pasted, setPasted] = useState("");
  const [showOut, setShowOut] = useState(false);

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

  const sayError = (message: string) => showToast({ message, tone: "error" });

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
      showToast({
        message,
        undo: () => {
          edit((current) => (current === after && before !== null ? before : current));
          onUndo?.();
        },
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
        sayError(outcome.error);
        setLocal(null);
      }
      window.dispatchEvent(new Event(KITCHEN_CHANGED));
    });
    if (!message) return;
    showToast({
      message,
      undo: () => {
        onUndo?.();
        shownRef.current = before;
        setLocal({ base, body: before });
        queue.current = saved.then(async (outcome) => {
          const data = outcome.ok ? (outcome.data as { kitchen: string; before: string; after: string } | null) : null;
          if (!data) return;
          const undone = await restoreKitchen(data);
          if (!undone.ok) {
            sayError(undone.error);
            setLocal(null);
          }
          window.dispatchEvent(new Event(KITCHEN_CHANGED));
        });
      },
    });
  }

  const name = attributes.name?.trim() || context?.self?.name || "Pantry";
  const locations = pantry.locations.map((location) => location.name);
  const live = pantry.items.filter((item) => !item.out);
  const outItems = pantry.items.filter((item) => item.out);
  const buyItems = pantry.items.filter((item) => item.buy);

  const lifeRules = useMemo(() => withUserRules(context?.shelfLife), [context?.shelfLife]);
  const rowsFor = useCallback(
    (items: PantryItem[]): PantryRowModel[] =>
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
    if (!editable || !quickAdd.length) return;
    const ops: PantryOp[] = quickAdd.map((entry) => {
      const outMatch = pantry.items.find((item) => item.out && normalizeName(item.name) === normalizeName(entry.draft.name));
      return outMatch
        ? { op: "restock", ref: refOf(outMatch), today, bought: entry.draft.dates.bought }
        : { op: "add", location: entry.location, drafts: [entry.draft] };
    });
    run(ops, quickAdd.length === 1 ? `Added ${quickAdd[0].draft.name} to ${quickAdd[0].location}` : `Added ${plural(quickAdd.length, "item")}`);
    setQuery("");
  };

  const selectedItem = selected
    ? (pantry.items.find((item) => item.line === selected.line && item.name === selected.name) ??
      pantry.items.find((item) => item.name === selected.name) ??
      null)
    : null;
  const select = (item: PantryItem) => setSelected({ line: item.line, name: item.name });
  /** Used up, and into the waste log (taken back by Undo). */
  const toss = (item: PantryItem) => {
    const entry = { day: today, name: item.name, kitchen: name };
    const changed = () => window.dispatchEvent(new Event(KITCHEN_CHANGED));
    run([{ op: "out", ref: refOf(item) }], `${WORDS.tossed} ${item.name}`, () => void logWaste({ entries: [entry], undo: true }).then(changed));
    void logWaste({ entries: [entry] }).then(changed);
  };

  const openPaste = (text = "") => {
    setPasted(text);
    setMode("paste");
  };

  const counts = `${plural(live.length, "item")} · ${urgent.length} to use soon · ${buyItems.length} to buy`;

  return (
    <section ref={rootRef} className="vault-pantry" aria-label={name}>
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
                      {WORDS.usedUp}
                    </button>
                    {storageOf(row.first.location) !== "freezer" && row.freshness.state !== "past" ? (
                      <button
                        type="button"
                        aria-label={`Freeze ${row.first.name}`}
                        onClick={() =>
                          run([{ op: "move", ref: refOf(row.first), location: freezer, today }], `${row.first.name} frozen · its clock is paused`)
                        }
                      >
                        <Snowflake aria-hidden="true" />
                      </button>
                    ) : null}
                    <button type="button" aria-label={`Toss ${row.first.name}`} onClick={() => toss(row.first)}>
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
                  <PantryRow key={row.key} row={row} today={today} editable={editable} onOpen={() => select(row.first)} onOp={run} />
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
          <button
            type="button"
            className="vault-pantry-eyebrow vault-pantry-out-toggle"
            aria-expanded={showOut}
            onClick={() => setShowOut((value) => !value)}
          >
            <span>
              {WORDS.ranOut} · {outItems.length}
            </span>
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
                          {WORDS.restock}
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
        <PantryDock
          ctx={ctx}
          anchorRef={rootRef}
          name={name}
          today={today}
          query={query}
          quickAdd={quickAdd}
          buyCount={buyItems.length}
          onQuery={setQuery}
          onAdd={addFromQuery}
          onPasteList={openPaste}
          onShop={() => setMode("shop")}
        />
      ) : null}

      <ItemSheet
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
            outcome.ok ? showToast({ message: `${item.name} moved to ${kitchen.name}` }) : sayError(outcome.error),
          );
        }}
      />

      <ShoppingSheet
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
            `${plural(refs.length, "item")} put away · bought ${dayWords(bought, today)}`,
          );
          setMode(null);
        }}
      />

      <PasteSheet
        open={mode === "paste"}
        initialText={pasted}
        kitchen={{ name, locations, items: pantry.items }}
        today={today}
        onClose={() => setMode(null)}
        onSave={(ops, count, dated) => {
          run(ops, `Added ${plural(count, "item")}`);
          // Stock that came in earlier goes straight to dating.
          setMode(dated ? null : "triage");
        }}
      />

      <TriageSheet
        open={mode === "triage"}
        items={undated}
        today={today}
        onClose={() => setMode(null)}
        onDate={(item, dates) => run([{ op: "setDates", ref: refOf(item), dates }])}
      />
    </section>
  );
}
