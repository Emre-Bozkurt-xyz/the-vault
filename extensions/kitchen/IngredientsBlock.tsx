"use client";

import { Check, Minus, Play, Plus, ShoppingCart } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";

import type { BlockProps } from "@/lib/extension-api";
import { formatDueLabel, todayDayKey } from "@/lib/extension-api/dates";
import { useExtensionAction } from "@/lib/extension-api/react";
import { cn } from "@/lib/utils";

import { CookMode, type CookIngredient } from "./CookMode";
import { cookPlan, leftoverName } from "./lib/cook";
import type { ShelfLifeRule } from "./lib/freshness";
import { formatIngredientAmount, parseIngredients, type Ingredient } from "./lib/ingredients";
import { matchIngredient, type IngredientMatch, type KitchenRules, type MatchStatus } from "./lib/match";
import { parsePantry, type PantryItem } from "./lib/pantry";
import type { UnitSystem } from "./lib/quantity";
import { coverageOf, missingNames, type CoverageRow } from "./lib/recipes";
import { MadeThis, type MadeThisResult } from "./MadeThis";

type KitchenSnapshot = { id: string; name: string; canEdit: boolean; body: string };
type RecipeContext = {
  current: string | null;
  kitchens: KitchenSnapshot[];
  rules: KitchenRules;
  shelfLife: ShelfLifeRule[];
};

type Units = "written" | UnitSystem;
type RecipeDetails = { title: string; canEdit: boolean; steps: string[] };

const UNITS_KEY = "vault.kitchen.units";
/** Multipliers offered when the card does not say how many it serves. */
const FACTORS = [0.5, 1, 1.5, 2, 3, 4];

const STATUS_LABEL: Record<MatchStatus, string> = {
  have: "",
  low: "low",
  missing: "missing",
  staple: "staple",
  maybe: "?",
};

// The units choice is the reader's, kept in this browser for every card.
const unitListeners = new Set<() => void>();

function readUnits(): Units {
  const stored = window.localStorage.getItem(UNITS_KEY);
  return stored === "metric" || stored === "us" ? stored : "written";
}

function writeUnits(units: Units) {
  window.localStorage.setItem(UNITS_KEY, units);
  unitListeners.forEach((listener) => listener());
}

function subscribeUnits(listener: () => void) {
  unitListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    unitListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function factorLabel(factor: number): string {
  return factor === 0.5 ? "×½" : factor === 1.5 ? "×1½" : `×${factor}`;
}

/** The status dot: filled for have, half for low, ring for missing, dashed for a guess. */
function StatusDot({ status }: { status: MatchStatus | null }) {
  return (
    <svg
      className={cn("vault-ingredients-dot", status && `vault-ingredients-dot--${status}`)}
      width="14"
      height="14"
      viewBox="0 0 14 14"
      aria-hidden="true"
    >
      <circle cx="7" cy="7" r="5.5" />
      {status === "low" ? <path d="M7 1.5a5.5 5.5 0 0 1 0 11z" /> : null}
    </svg>
  );
}

/**
 * The note shown after a name. A leading parenthetical that restates the
 * amount ("(16 oz / 454 g)") is dropped once the amount is scaled or
 * converted, where it would no longer agree.
 */
function noteFor(ingredient: Ingredient, changed: boolean): string {
  if (!ingredient.note) return "";
  const note = changed ? ingredient.note.replace(/\(\s*[~≈]?\s*[\d¼½¾⅓⅔⅛][^)]*\)\s*/g, "").trim() : ingredient.note;
  if (!note) return "";
  return note.startsWith("(") ? ` ${note}` : `, ${note}`;
}

export default function IngredientsBlock({ ctx, attributes, body }: BlockProps) {
  const groups = useMemo(() => parseIngredients(body ?? ""), [body]);
  const baseServes = Number.parseInt(attributes.serves ?? "", 10);
  const hasServes = Number.isFinite(baseServes) && baseServes > 0;
  // The stepper's choice, tied to the `serves` it started from: editing the
  // attribute starts it again.
  const [servesChoice, setServesChoice] = useState<{ base: number; value: number } | null>(null);
  const serves = servesChoice && servesChoice.base === baseServes ? servesChoice.value : baseServes;
  const setServes = (update: (value: number) => number) => setServesChoice({ base: baseServes, value: update(serves) });
  const [factorIndex, setFactorIndex] = useState(FACTORS.indexOf(1));
  const units = useSyncExternalStore(subscribeUnits, readUnits, () => "written" as Units);
  const [kitchenId, setKitchenId] = useState<string | null>(null);
  const [context, setContext] = useState<RecipeContext | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [cooking, setCooking] = useState(false);
  // Counts openings, so the sheet starts from fresh suggestions each time.
  const [madeOpen, setMadeOpen] = useState(0);
  const [details, setDetails] = useState<RecipeDetails | null>(null);
  // A cook session: closing cook mode by accident resumes it; "I made this" ends it.
  const [cookSession, setCookSession] = useState(0);

  const loadContext = useExtensionAction(ctx, "vault.kitchen.recipeContext");
  const loadDetails = useExtensionAction(ctx, "vault.kitchen.recipeDetails");
  const applyCook = useExtensionAction(ctx, "vault.kitchen.applyCook");
  const remember = useExtensionAction(ctx, "vault.kitchen.rememberMatch");
  const addToList = useExtensionAction(ctx, "vault.kitchen.addToShoppingList");

  const refresh = useCallback(() => {
    if (!ctx.enabled) return Promise.resolve();
    return loadContext({}).then((outcome) => {
      if (outcome.ok) setContext(outcome.data as RecipeContext);
    });
  }, [ctx.enabled, loadContext]);

  // Coverage follows the pantry: reload when the page comes back into view
  // (after restocking in another tab, or on the phone after shopping).
  useEffect(() => {
    if (!ctx.enabled) return;
    let cancelled = false;
    const load = () =>
      void loadContext({}).then((outcome) => {
        if (!cancelled && outcome.ok) setContext(outcome.data as RecipeContext);
      });
    load();
    const onVisible = () => {
      if (document.visibilityState === "visible") load();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [ctx.enabled, loadContext]);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), 4500);
    return () => window.clearTimeout(timer);
  }, [message]);

  const setUnits = writeUnits;

  // By name, so the switch keeps its order between loads.
  const kitchens = useMemo(
    () => [...(context?.kitchens ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
    [context],
  );
  const kitchen =
    kitchens.find((entry) => entry.id === kitchenId) ??
    kitchens.find((entry) => entry.id === context?.current) ??
    (kitchens.length === 1 ? kitchens[0] : null);
  const stock = useMemo(() => (kitchen ? parsePantry(kitchen.body).items : null), [kitchen]);
  const otherStock = useMemo(
    () =>
      kitchens
        .filter((entry) => entry.id !== kitchen?.id)
        .map((entry) => ({ name: entry.name, items: parsePantry(entry.body).items })),
    [kitchens, kitchen],
  );

  const coverage = useMemo(
    () => (stock && context ? coverageOf(groups, stock, context.rules) : null),
    [groups, stock, context],
  );

  const factor = hasServes ? serves / baseServes : FACTORS[factorIndex];
  const system: UnitSystem | null = units === "written" ? null : units;
  const changed = factor !== 1 || system !== null;

  /** Where else a missing thing is: "at Ems'". */
  const elsewhereFor = (ingredient: Ingredient): string | null => {
    if (!context) return null;
    const found = otherStock.find(({ items }) => {
      const status = matchIngredient(ingredient.name, items as PantryItem[], context.rules).status;
      return status === "have" || status === "low";
    });
    return found ? `at ${found.name}` : null;
  };

  const answer = async (row: CoverageRow, same: boolean) => {
    if (!context || !row.match.suggestion) return;
    const pair = { from: row.ingredient.name, to: row.match.suggestion };
    // Decide at once on this card; the note catches up in the background.
    setContext({
      ...context,
      rules: same
        ? { ...context.rules, aliases: [...context.rules.aliases, pair] }
        : { ...context.rules, rejected: [...context.rules.rejected, pair] },
    });
    const outcome = await remember({ ingredient: pair.from, pantryItem: pair.to, same });
    if (!outcome.ok) {
      setMessage(outcome.error);
      void refresh();
    }
  };

  const listMissing = async () => {
    if (!coverage || !kitchen) return;
    const names = missingNames(coverage);
    if (names.length === 0) return;
    setBusy(true);
    const outcome = await addToList({ kitchen: kitchen.id, items: names });
    setBusy(false);
    setMessage(outcome.ok ? `${names.length} added to ${kitchen.name}'s list` : outcome.error);
    if (outcome.ok) void refresh();
  };

  /** Steps and title, read when cook mode or "I made this" first opens (and again after edits). */
  const fetchDetails = () => {
    if (!ctx.documentId) return;
    void loadDetails({ documentId: ctx.documentId, body: body ?? "" }).then((outcome) => {
      if (outcome.ok) setDetails(outcome.data as RecipeDetails);
      else setDetails({ title: "Recipe", canEdit: false, steps: [] });
    });
  };

  const openCook = () => {
    setCooking(true);
    fetchDetails();
  };

  const openMade = () => {
    setCooking(false);
    setMadeOpen((count) => count + 1);
    if (!details) fetchDetails();
  };

  const finishCook = async ({ choices, leftovers }: MadeThisResult) => {
    const changes = choices
      .filter(({ choice }) => choice !== "keep")
      .map(({ line, choice }) => ({ ref: line.ref, set: choice === "out" ? null : line.less?.amount ?? null }));
    setBusy(true);
    const outcome = await applyCook({
      kitchen: kitchen?.id ?? "",
      today: todayDayKey(),
      changes: kitchen ? changes : [],
      leftovers: kitchen && leftovers > 0 ? { name: leftoverName(details?.title ?? "Leftovers"), portions: leftovers } : null,
      recipe: ctx.documentId ? { documentId: ctx.documentId, body: body ?? "" } : null,
    });
    setBusy(false);
    setMadeOpen(0);
    setTicked(new Set());
    if (outcome.ok) setCookSession((session) => session + 1);
    setMessage(outcome.ok ? (outcome.message ?? "Logged") : outcome.error);
    if (outcome.ok) void refresh();
  };

  const toggle = (line: number) =>
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(line)) next.delete(line);
      else next.add(line);
      return next;
    });

  if (groups.length === 0) {
    return (
      <section className="vault-pantry vault-ingredients" aria-label="Ingredients">
        <p className="vault-pantry-empty">Add ingredients as a list inside this card, one per line.</p>
      </section>
    );
  }

  const counts = coverage?.counts ?? null;
  const toList = coverage ? missingNames(coverage) : [];
  const onList = coverage
    ? coverage.groups.flatMap((group) => group.rows).filter((row) => row.match.status === "missing" && row.match.onList).length
    : 0;
  const canCook = ctx.enabled && Boolean(ctx.documentId);
  const madeCount = Number.parseInt(attributes.made ?? "", 10);
  const madeLine =
    madeCount > 0
      ? `Made ${madeCount === 1 ? "once" : `${madeCount} times`}${attributes.last ? ` · last ${formatDueLabel(attributes.last, todayDayKey()).toLowerCase()}` : ""}`
      : null;
  const cookIngredients: CookIngredient[] = groups.flatMap((group) =>
    group.items.map((ingredient) => ({
      key: ingredient.line,
      group: group.name,
      amount: formatIngredientAmount(ingredient, factor, system ?? "metric"),
      name: system === null && factor === 1 && !ingredient.quantity ? ingredient.text : ingredient.name,
      note: system === null && factor === 1 && !ingredient.quantity ? "" : noteFor(ingredient, changed),
    })),
  );
  const rowsByLine = new Map<number, CoverageRow>(
    (coverage?.groups ?? []).flatMap((group) => group.rows.map((row) => [row.ingredient.line, row] as const)),
  );

  return (
    <section className="vault-pantry vault-ingredients" aria-label="Ingredients">
      <div className="vault-ingredients-head">
        <div className="vault-ingredients-row">
          <span className="vault-ingredients-label">
            Ingredients
            {attributes.time ? <span className="vault-ingredients-time"> · {attributes.time}</span> : null}
            {madeLine ? <span className="vault-ingredients-time"> · {madeLine}</span> : null}
          </span>
          <div className="vault-ingredients-segment" role="group" aria-label="Units">
            {(["written", "metric", "us"] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={units === option}
                className={cn(units === option && "is-active")}
                onClick={() => setUnits(option)}
              >
                {option === "written" ? "As written" : option === "metric" ? "Metric" : "US"}
              </button>
            ))}
          </div>
        </div>

        <div className="vault-ingredients-row">
          <div className="vault-ingredients-stepper">
            <span className="vault-ingredients-stepper-label">{hasServes ? "Serves" : "Scale"}</span>
            <button
              type="button"
              aria-label={hasServes ? "Fewer servings" : "Smaller batch"}
              disabled={hasServes ? serves <= 1 : factorIndex === 0}
              onClick={() => (hasServes ? setServes((value) => Math.max(1, value - 1)) : setFactorIndex((index) => Math.max(0, index - 1)))}
            >
              <Minus aria-hidden="true" />
            </button>
            <span className="vault-ingredients-stepper-value" aria-live="polite">
              {hasServes ? serves : factorLabel(FACTORS[factorIndex])}
            </span>
            <button
              type="button"
              aria-label={hasServes ? "More servings" : "Bigger batch"}
              disabled={hasServes ? serves >= 99 : factorIndex === FACTORS.length - 1}
              onClick={() =>
                hasServes ? setServes((value) => Math.min(99, value + 1)) : setFactorIndex((index) => Math.min(FACTORS.length - 1, index + 1))
              }
            >
              <Plus aria-hidden="true" />
            </button>
          </div>

          {kitchens.length > 1 && kitchens.length <= 3 ? (
            <div className="vault-ingredients-segment" role="group" aria-label="Kitchen">
              {kitchens.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  aria-pressed={entry.id === kitchen?.id}
                  className={cn(entry.id === kitchen?.id && "is-active")}
                  onClick={() => setKitchenId(entry.id)}
                >
                  {entry.name}
                </button>
              ))}
            </div>
          ) : kitchens.length > 3 ? (
            <label className="vault-ingredients-select">
              <span className="sr-only">Kitchen</span>
              <select value={kitchen?.id ?? ""} onChange={(event) => setKitchenId(event.target.value || null)}>
                {kitchen ? null : <option value="">Pick a kitchen</option>}
                {kitchens.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>

        {counts && kitchen ? (
          <div className="vault-ingredients-coverage">
            <div className="vault-ingredients-coverage-line">
              <span>
                <strong>
                  {counts.covered} of {counts.needed}
                </strong>{" "}
                at {kitchen.name}
              </span>
              <span className="vault-ingredients-gaps">
                {[
                  counts.missing ? `${counts.missing} missing` : "",
                  onList ? `${onList} on the list` : "",
                  counts.maybe ? `${counts.maybe} to confirm` : "",
                ]
                  .filter(Boolean)
                  .join(" · ") || "You have everything"}
              </span>
            </div>
            <div
              className="vault-ingredients-bar"
              role="progressbar"
              aria-label="Ingredients you have"
              aria-valuemin={0}
              aria-valuemax={counts.needed}
              aria-valuenow={counts.covered}
            >
              <span style={{ width: `${counts.needed ? (counts.covered / counts.needed) * 100 : 0}%` }} />
            </div>
            {toList.length > 0 && kitchen.canEdit ? (
              <button type="button" className="vault-pantry-button vault-ingredients-list-button" disabled={busy} onClick={listMissing}>
                <ShoppingCart aria-hidden="true" />
                Add {toList.length} missing to {kitchen.name}&apos;s list
              </button>
            ) : null}
          </div>
        ) : ctx.enabled && context && kitchens.length === 0 ? (
          <p className="vault-ingredients-hint">Add a pantry to a note to see what you have for this.</p>
        ) : ctx.enabled && context && !kitchen ? (
          <p className="vault-ingredients-hint">Pick a kitchen to check what you have.</p>
        ) : null}
      </div>

      {groups.map((group, groupIndex) => (
        <div key={`${group.name ?? ""}:${groupIndex}`} className="vault-ingredients-group">
          {group.name ? <p className="vault-pantry-eyebrow">{group.name}</p> : null}
          <ul className="vault-ingredients-list">
            {group.items.map((ingredient) => {
              const row = rowsByLine.get(ingredient.line);
              const match: IngredientMatch | null = row?.match ?? null;
              const status = match?.status ?? null;
              const done = ticked.has(ingredient.line);
              const amount = formatIngredientAmount(ingredient, factor, system ?? "metric");
              const written = system === null && factor === 1;
              const where = status === "missing" && !match?.onList ? elsewhereFor(ingredient) : null;
              const tag =
                status === "missing" && match?.onList
                  ? "on list"
                  : where ?? (status ? STATUS_LABEL[status] : "");
              return (
                <li key={ingredient.line} className={cn("vault-ingredients-item", done && "is-ticked", ingredient.optional && "is-optional")}>
                  <button type="button" className="vault-ingredients-item-main" aria-pressed={done} onClick={() => toggle(ingredient.line)}>
                    <StatusDot status={status} />
                    <span className="vault-ingredients-text">
                      {written ? (
                        <span>{ingredient.text}</span>
                      ) : (
                        <>
                          {amount ? <strong>{amount} </strong> : null}
                          <span>{ingredient.name}</span>
                          <span className="vault-ingredients-note">{noteFor(ingredient, changed)}</span>
                        </>
                      )}
                    </span>
                    {done ? (
                      <Check className="vault-ingredients-check" aria-label="Done" />
                    ) : tag ? (
                      <span className={cn("vault-ingredients-tag", status && `vault-ingredients-tag--${status}`, where && "is-elsewhere")}>
                        {ingredient.optional && status === "missing" ? "optional" : tag}
                      </span>
                    ) : null}
                  </button>
                  {status === "maybe" && match?.suggestion && row ? (
                    <div className="vault-ingredients-maybe">
                      <span>Use your {match.suggestion}?</span>
                      <button type="button" className="vault-pantry-primary" onClick={() => void answer(row, true)}>
                        Yes
                      </button>
                      <button type="button" className="vault-pantry-button" onClick={() => void answer(row, false)}>
                        No
                      </button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ))}

      {canCook ? (
        <div className="vault-ingredients-actions">
          <button type="button" className="vault-pantry-primary" onClick={openCook}>
            <Play aria-hidden="true" />
            Cook
          </button>
          <button type="button" className="vault-pantry-button" onClick={openMade}>
            I made this
          </button>
        </div>
      ) : null}

      {message ? (
        <div className="vault-pantry-toast" role="status">
          <span>{message}</span>
        </div>
      ) : null}

      <CookMode
        key={cookSession}
        open={cooking}
        title={details?.title ?? "Recipe"}
        steps={cooking && details ? details.steps : null}
        ingredients={cookIngredients}
        ticked={ticked}
        onToggle={toggle}
        onClose={() => setCooking(false)}
        onFinish={openMade}
      />

      {madeOpen > 0 ? (
        <MadeThis
          key={madeOpen}
          kitchenName={kitchen?.canEdit ? kitchen.name : null}
          lines={coverage && kitchen?.canEdit ? cookPlan(coverage, factor) : []}
          defaultLeftovers={hasServes ? Math.max(1, serves - 2) : 2}
          busy={busy}
          onClose={() => setMadeOpen(0)}
          onApply={(result) => void finishCook(result)}
        />
      ) : null}
    </section>
  );
}
