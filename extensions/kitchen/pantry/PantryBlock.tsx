"use client";

import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { BlockProps } from "@/lib/extension-api";
import { addDaysToDayKey, todayDayKey } from "@/lib/extension-api/dates";
import { showToast, useExtensionAction } from "@/lib/extension-api/react";
import { cn } from "@/lib/utils";

import { FoodPageOffer } from "../FoodPageOffer";
import {
  KITCHEN_CHANGED,
  freshnessLabel,
  freshnessOf,
  goesOff,
  isUrgent,
  storageOf,
  urgencyRank,
  withUserRules,
} from "../lib/freshness";
import { applyPantryOp, migrateNeverStocked, planAdd, refOf, type PantryOp } from "../lib/ops";
import { groupBatches, normalizeName, parsePantry, type PantryItem } from "../lib/pantry";
import { parseQuickAdd } from "../lib/quick-add";
import { Ring } from "../Ring";
import { Chip, Menu, Row } from "../ui";
import { plural, WORDS } from "../ui/words";
import { ItemSheet } from "./ItemSheet";
import { PantryDock, type DockEntry, type EntryChange } from "./PantryDock";
import { PantryRow } from "./PantryRow";
import { PasteSheet } from "./PasteSheet";
import { displayName, isDated, type PantryRowModel, type WidgetContext } from "./shared";
import { ShoppingSheet } from "./ShoppingSheet";
import { TriageSheet } from "./TriageSheet";

/** How many Use soon rows show before "N more". */
const SOON_SHOWN = 3;

/** The "not sure" names the user's settings hold for this kitchen. */
function seenIn(settings: unknown, kitchen: string | null): string[] {
  if (!kitchen || !settings || typeof settings !== "object") return [];
  const seen = (settings as { undatedSeen?: unknown }).undatedSeen;
  if (!seen || typeof seen !== "object") return [];
  const names = (seen as Record<string, unknown>)[kitchen];
  return Array.isArray(names) ? names.filter((name): name is string => typeof name === "string") : [];
}

/**
 * The `:::pantry` widget (docs/32_KITCHEN_PLAN.md §5, docs/33_KITCHEN_POLISH_PLAN.md
 * §4.3): the list, with the dock, the sheets and every write. In Live mode
 * writes go through `editBody`; in Read mode, for someone who may edit the
 * kitchen, through the `editPantry` action. Every write with a message shows
 * the host toast with Undo. Never-stocked `:out :buy` lines show (and are
 * written, on the first edit) under To buy.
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
  // The view moves never-stocked lines into To buy; the document follows on the first edit.
  const pantry = useMemo(() => parsePantry(migrateNeverStocked(shown)), [shown]);
  const editable = Boolean(editBody) || remote;
  const [tab, setTab] = useState<string>("All");
  const [query, setQuery] = useState("");
  const [changes, setChanges] = useState<Record<number, EntryChange>>({});
  // The open item, by line and name: its text changes with every edit made
  // from the sheet, and a move changes its line, so neither alone is stable.
  const [selected, setSelected] = useState<{ line: number; name: string } | null>(null);
  const [mode, setMode] = useState<null | "shop" | "triage" | "paste">(null);
  const [pasted, setPasted] = useState("");
  const [showOut, setShowOut] = useState(false);
  const [allSoon, setAllSoon] = useState(false);
  const [notSure, setNotSure] = useState<string[]>([]);

  const loadContext = useExtensionAction(ctx, "vault.kitchen.widgetContext");
  const setCurrent = useExtensionAction(ctx, "vault.kitchen.setCurrentKitchen");
  const moveToKitchen = useExtensionAction(ctx, "vault.kitchen.moveToKitchen");
  const editPantry = useExtensionAction(ctx, "vault.kitchen.editPantry");
  const restoreKitchen = useExtensionAction(ctx, "vault.kitchen.restoreKitchen");
  const logWaste = useExtensionAction(ctx, "vault.kitchen.logWaste");
  const dismissUndated = useExtensionAction(ctx, "vault.kitchen.dismissUndated");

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

  /** Applies ops to the body the editor holds now (To buy first); the toast can undo them. */
  function run(ops: PantryOp[], message?: string, onUndo?: () => void) {
    if (ops.length === 0) return;
    const all: PantryOp[] = [{ op: "migrate" }, ...ops];
    if (!editBody) {
      if (remote) runRemote(all, message, onUndo);
      return;
    }
    const edit = editBody;
    let before: string | null = null;
    let after: string | null = null;
    edit((current) => {
      before = current;
      after = all.reduce((text, op) => applyPantryOp(text, op), current);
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
  // The name only repeats the document's title on a kitchen's own page: then it is not shown.
  const showName = Boolean(attributes.name?.trim() || context?.self) && normalizeName(name) !== normalizeName(context?.self?.title ?? (attributes.name ? "" : name));
  const locations = pantry.locations.map((location) => location.name);
  const stock = pantry.items.filter((item) => !item.toBuy);
  const live = stock.filter((item) => !item.out);
  const outItems = stock.filter((item) => item.out);
  const buyItems = pantry.items.filter((item) => item.buy);
  const toBuyCount = buyItems.filter((item) => !item.got).length;

  const lifeRules = useMemo(() => withUserRules(context?.shelfLife), [context?.shelfLife]);
  const rowsFor = useCallback(
    (items: PantryItem[]): PantryRowModel[] =>
      groupBatches(items).map((batches) => ({
        key: `${batches[0].line}:${batches[0].raw}`,
        batches,
        first: batches[0],
        freshness: freshnessOf(batches[0], today, lifeRules),
        goesOff: goesOff(batches[0], lifeRules),
      })),
    [today, lifeRules],
  );

  const parsed = useMemo(
    () => (query.trim() ? parseQuickAdd(query, today, { locations, items: stock }) : []),
    // `locations` and `stock` are derived from `pantry`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [query, today, pantry],
  );
  const entries: DockEntry[] = parsed.map((entry, index) => {
    const change = changes[index] ?? {};
    const location = change.location ?? entry.location;
    const dates = { ...entry.draft.dates };
    if (change.bought !== undefined) {
      delete dates.bought;
      delete dates.frozen;
      if (change.bought) dates.bought = change.bought;
    }
    if (storageOf(location) === "freezer" && dates.bought) dates.frozen = dates.bought;
    else if (change.location !== undefined && storageOf(location) !== "freezer") delete dates.frozen;
    const next = { ...entry, location, draft: { ...entry.draft, dates } };
    return { entry: next, plan: planAdd(next, stock, today) };
  });

  const filterKey = parsed.length === 1 ? normalizeName(parsed[0].draft.name) : normalizeName(query);
  const matching = filterKey
    ? live.filter((item) => normalizeName(item.name).includes(filterKey) || item.members?.some((m) => normalizeName(m).includes(filterKey)))
    : live;
  // Typing filters the list in place; a new name that matches nothing leaves it as it is.
  const visible = (matching.length ? matching : live).filter((item) => tab === "All" || item.location === tab);
  const sections = (locations.length ? locations : [null]).map((location) => ({
    location,
    rows: rowsFor(visible.filter((item) => item.location === location)),
  }));
  const unplaced = visible.filter((item) => item.location !== null && !locations.includes(item.location));
  if (unplaced.length) sections.push({ location: null, rows: rowsFor(unplaced) });

  const urgent = rowsFor(live)
    .filter((row) => isUrgent(row.freshness.state))
    .sort((a, b) => urgencyRank(a.freshness) - urgencyRank(b.freshness));
  const freezer = locations.find((location) => storageOf(location) === "freezer") ?? "Freezer";
  const isCurrent = context?.self && context.current === context.self.id;
  const kitchenId = context?.self?.id ?? ctx.documentId ?? null;

  // Undated things that go off, in the fridge or freezer, not already answered "not sure".
  const seen = new Set([...seenIn(ctx.settings, kitchenId), ...notSure]);
  const undated = live.filter(
    (item) => !item.members && !isDated(item) && storageOf(item.location) !== "shelf" && goesOff(item, lifeRules) && !seen.has(normalizeName(item.name)),
  );
  const storages = new Set(undated.map((item) => storageOf(item.location)));
  const undatedWhere = storages.size > 1 ? "the fridge and freezer" : storages.has("freezer") ? "the freezer" : "the fridge";

  const elsewhereOf = (itemName: string) => {
    const key = normalizeName(itemName);
    return (context?.kitchens ?? []).filter((kitchen) => kitchen.items.some((entry) => normalizeName(entry) === key));
  };

  const addFromQuery = () => {
    const adding = entries.filter((entry) => entry.plan.ops.length > 0);
    if (!editable || !adding.length) return;
    const first = adding[0];
    run(
      adding.flatMap((entry) => entry.plan.ops),
      adding.length === 1
        ? first.plan.kind === "topUp" && first.plan.note
          ? first.plan.note
          : first.plan.kind === "restock"
            ? `${first.entry.draft.name} back in stock`
            : `Added ${first.entry.draft.name} to ${first.entry.location}`
        : `Added ${plural(adding.length, "item")}`,
    );
    setQuery("");
    setChanges({});
  };

  const selectedItem = selected
    ? (pantry.items.find((item) => item.line === selected.line && item.name === selected.name) ??
      pantry.items.find((item) => item.name === selected.name) ??
      null)
    : null;
  const selectedBatches = selectedItem ? (groupBatches(stock).find((group) => group.includes(selectedItem)) ?? [selectedItem]) : null;
  const select = (item: PantryItem) => setSelected({ line: item.line, name: item.name });
  /** Used up, and into the waste log (taken back by Undo). */
  const toss = (item: PantryItem) => {
    const entry = { day: today, name: item.name, kitchen: name };
    const changed = () => window.dispatchEvent(new Event(KITCHEN_CHANGED));
    run([{ op: "out", ref: refOf(item) }], `${WORDS.tossed} ${displayName(item.name)}`, () => void logWaste({ entries: [entry], undo: true }).then(changed));
    void logWaste({ entries: [entry] }).then(changed);
  };

  const openPaste = (text = "") => {
    setPasted(text);
    setMode("paste");
  };

  const forget = (items: PantryItem[]) => {
    const names = items.map((item) => normalizeName(item.name));
    setNotSure((value) => [...value, ...names]);
    if (kitchenId) void dismissUndated({ kitchen: kitchenId, names });
  };

  const counts = [live.length ? plural(live.length, "item") : "", toBuyCount ? `${toBuyCount} to buy` : ""].filter(Boolean).join(" · ");
  const soonShown = allSoon ? urgent : urgent.slice(0, SOON_SHOWN);

  return (
    <section ref={rootRef} className="vault-pantry" aria-label={name}>
      <header className="vault-pantry-header">
        <div className="vault-pantry-title-row">
          <div className="vault-pantry-heading">
            {showName ? <h3 className="vault-pantry-title">{name}</h3> : null}
            {counts ? <p className="vault-pantry-counts">{counts}</p> : null}
          </div>
          {context?.self ? (
            isCurrent ? (
              <span className="vault-pantry-here">
                <span className="vault-pantry-here-dot" aria-hidden="true" />
                You&apos;re here
              </span>
            ) : (
              <Chip
                onClick={() => {
                  void setCurrent({ kitchen: context.self?.id }).then((outcome) => {
                    if (outcome.ok) setContext((value) => (value ? { ...value, current: value.self?.id ?? null } : value));
                  });
                }}
              >
                I&apos;m here now
              </Chip>
            )
          ) : null}
        </div>
      </header>

      {urgent.length > 0 && !query ? (
        <div className="vault-pantry-soon">
          <p className="vault-pantry-eyebrow vault-pantry-eyebrow--soon">Use soon</p>
          <ul className="vault-pantry-list" aria-label="Use soon">
            {soonShown.map((row) => {
              const item = row.first;
              const itemName = displayName(item.name);
              return (
                <Row
                  key={row.key}
                  className="vault-pantry-row vault-pantry-soon-row"
                  leading={
                    <span className="vault-pantry-ring-slot">
                      <Ring freshness={row.freshness} />
                    </span>
                  }
                  title={itemName}
                  detail={
                    <>
                      <span className={cn("vault-pantry-state", `vault-pantry-state--${row.freshness.state}`)}>{freshnessLabel(row.freshness)}</span>
                      {item.location ? ` · ${item.location}` : ""}
                    </>
                  }
                  onOpen={() => select(item)}
                  trailing={
                    editable ? (
                      <>
                        <Chip onClick={() => run([{ op: "out", ref: refOf(item) }], `${itemName} ${WORDS.usedUp.toLowerCase()}`)}>{WORDS.usedUp}</Chip>
                        <Menu
                          label={`More for ${itemName}`}
                          items={[
                            ...(storageOf(item.location) !== "freezer" && row.freshness.state !== "past"
                              ? [
                                  {
                                    label: "Freeze",
                                    onSelect: () =>
                                      run([{ op: "move", ref: refOf(item), location: freezer, today }], `${itemName} frozen · its clock is paused`),
                                  },
                                ]
                              : []),
                            { label: WORDS.tossed, onSelect: () => toss(item) },
                          ]}
                        />
                      </>
                    ) : null
                  }
                />
              );
            })}
          </ul>
          {urgent.length > SOON_SHOWN ? (
            <button type="button" className="vault-pantry-more" aria-expanded={allSoon} onClick={() => setAllSoon((value) => !value)}>
              {allSoon ? "Fewer" : `${urgent.length - SOON_SHOWN} more`}
            </button>
          ) : null}
        </div>
      ) : null}

      {editable && undated.length > 0 && !query ? (
        <button type="button" className="vault-pantry-link vault-pantry-undated" onClick={() => setMode("triage")}>
          {plural(undated.length, "thing")} in {undatedWhere} {undated.length === 1 ? "has" : "have"} no date
        </button>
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
                    ringColumn={section.rows.some((entry) => entry.goesOff && entry.freshness.state !== "none")}
                    onOpen={() => select(row.first)}
                    onOp={run}
                  />
                ))}
              </ul>
            </div>
          ))}
        {live.length === 0 && !query ? (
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
        {live.length === 0 && !query && editable ? <FoodPageOffer ctx={ctx} /> : null}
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
            <ChevronDown aria-hidden="true" className={cn("vault-pantry-out-chevron", showOut && "is-open")} />
          </button>
          {showOut ? (
            <ul className="vault-pantry-list" aria-label={WORDS.ranOut}>
              {outItems.map((item) => {
                const others = elsewhereOf(item.name);
                const itemName = displayName(item.name);
                return (
                  <Row
                    key={`${item.line}:${item.raw}`}
                    className="vault-pantry-row is-out"
                    title={itemName}
                    detail={[item.buy ? "on the list" : "", others.length ? `${others.map((kitchen) => kitchen.name).join(", ")} has some` : ""].filter(Boolean).join(" · ") || null}
                    onOpen={() => select(item)}
                    trailing={
                      editable ? (
                        <Chip className="vault-pantry-quiet" onClick={() => run([{ op: "restock", ref: refOf(item), today }], `${itemName} restocked`)}>
                          {WORDS.restock}
                        </Chip>
                      ) : null
                    }
                  />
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
          entries={entries}
          locations={locations}
          buyCount={toBuyCount}
          onQuery={(value) => {
            setQuery(value);
            setChanges({});
          }}
          onChange={(index, change) => setChanges((value) => ({ ...value, [index]: { ...value[index], ...change } }))}
          onAdd={addFromQuery}
          onPasteList={openPaste}
          onShop={() => setMode("shop")}
        />
      ) : null}

      <ItemSheet
        batches={selectedBatches}
        today={today}
        lifeRules={lifeRules}
        locations={locations}
        editable={editable}
        otherKitchens={(context?.kitchens ?? []).filter((kitchen) => kitchen.canEdit)}
        onClose={() => setSelected(null)}
        onOp={(ops, message) => run(ops, message)}
        onRename={(next) => setSelected((value) => (value ? { ...value, name: next } : value))}
        onToss={toss}
        onMove={(item, kitchen) => {
          if (!ctx.documentId) return;
          setSelected(null);
          void moveToKitchen({ documentId: ctx.documentId, index: 0, ref: refOf(item), toKitchen: kitchen.id }).then((outcome) =>
            outcome.ok ? showToast({ message: `${displayName(item.name)} moved to ${kitchen.name}` }) : sayError(outcome.error),
          );
        }}
      />

      <ShoppingSheet
        open={mode === "shop"}
        name={name}
        items={buyItems}
        stock={pantry.items}
        locations={locations}
        today={today}
        editable={editable}
        elsewhereOf={elsewhereOf}
        onClose={() => setMode(null)}
        onOp={run}
      />

      <PasteSheet
        open={mode === "paste"}
        initialText={pasted}
        kitchen={{ name, locations, items: stock }}
        today={today}
        onClose={() => setMode(null)}
        onSave={(ops, count, dated) => {
          run(ops, `Added ${plural(count, "item")}`);
          // Stock that came in earlier goes straight to dating, when anything needs it.
          setMode(dated ? null : "triage");
        }}
      />

      <TriageSheet
        open={mode === "triage"}
        items={undated}
        today={today}
        where={undatedWhere}
        onClose={() => setMode(null)}
        onDateAll={(items, days) => {
          const bought = addDaysToDayKey(today, -days);
          run(
            items.map((item) => ({ op: "setDates", ref: refOf(item), dates: { bought } })),
            `Dated ${plural(items.length, "thing")}`,
          );
          setMode(null);
        }}
        onDate={(item, dates) => run([{ op: "setDates", ref: refOf(item), dates }])}
        onNotSure={(items) => {
          forget(items);
          if (items.length === undated.length) setMode(null);
        }}
      />
    </section>
  );
}
