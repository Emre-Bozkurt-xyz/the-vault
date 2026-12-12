"use client";

import { Check, Play, ShoppingCart } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import type { BlockProps } from "@/lib/extension-api";
import { todayDayKey } from "@/lib/extension-api/dates";
import { showToast, useExtensionAction } from "@/lib/extension-api/react";
import { cn } from "@/lib/utils";

import { CookMode, type CookIngredient } from "./CookMode";
import { cookPlan, leftoverName, madeSummary } from "./lib/cook";
import type { ShelfLifeRule } from "./lib/freshness";
import { formatIngredientAmount, isIngredientsHeading, parseIngredients, type Ingredient } from "./lib/ingredients";
import { matchIngredient, type IngredientMatch, type KitchenRules } from "./lib/match";
import { parsePantry, type PantryItem } from "./lib/pantry";
import { unitInfo, type UnitSystem } from "./lib/quantity";
import { coverageOf, missingNames, type CoverageRow } from "./lib/recipes";
import { MadeThis, type MadeThisResult } from "./MadeThis";
import { Button, Checkbox, Menu, Select, Stepper, type MenuItem } from "./ui";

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

/**
 * Whether the block sits right under a heading that already says
 * "Ingredients" (Read mode: the rendered heading; Live mode: its source
 * line). The block does not get the document's text, so this looks at the
 * page: an element just before the block, called Ingredients, that is a
 * heading. It is a heuristic: a heading separated from the card by other
 * content is not noticed, and the card then keeps its own label.
 */
function followsIngredientsHeading(element: HTMLElement): boolean {
  let node: HTMLElement | null = element;
  for (let depth = 0; node && depth < 6; depth += 1) {
    let sibling = node.previousElementSibling as HTMLElement | null;
    // An empty spacer line does not count as content.
    while (sibling && !(sibling.textContent ?? "").trim() && !sibling.querySelector("img, svg, canvas")) {
      sibling = sibling.previousElementSibling as HTMLElement | null;
    }
    if (sibling) {
      // The contract heading classes (docs/CSS_CONTRACT.md) mark a heading in
      // Read and Live alike: Live wraps it in a `.vault-md-hN` block (docs/35).
      const heading =
        /^H[1-6]$/.test(sibling.tagName) ||
        /(^|\s)vault-md-h[1-6](\s|$)/.test(sibling.className.toString()) ||
        /head/i.test(sibling.className.toString());
      return heading && isIngredientsHeading(sibling.textContent ?? "");
    }
    node = node.parentElement;
  }
  return false;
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

/** The amount scaled and in the chosen units; "as written" keeps each unit as it was written. */
function amountOf(ingredient: Ingredient, factor: number, system: UnitSystem | null): string {
  const own = ingredient.unit ? unitInfo(ingredient.unit)?.system : undefined;
  return formatIngredientAmount(ingredient, factor, system ?? own ?? "metric");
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
  const [cooking, setCooking] = useState(false);
  // Counts openings, so the sheet starts from fresh suggestions each time.
  const [madeOpen, setMadeOpen] = useState(0);
  const [details, setDetails] = useState<RecipeDetails | null>(null);
  // A cook session: closing cook mode by accident resumes it; "I made this" ends it.
  const [cookSession, setCookSession] = useState(0);
  const sectionRef = useRef<HTMLElement>(null);
  const [followsHeading, setFollowsHeading] = useState(false);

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

  // Looked up once the card is on the page (and again when its text changes).
  useEffect(() => {
    setFollowsHeading(sectionRef.current ? followsIngredientsHeading(sectionRef.current) : false);
  }, [body]);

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
      showToast({ message: outcome.error, tone: "error" });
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
    showToast(outcome.ok ? { message: `${names.length} added to ${kitchen.name}'s list` } : { message: outcome.error, tone: "error" });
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
    showToast(outcome.ok ? { message: outcome.message ?? "Logged" } : { message: outcome.error, tone: "error" });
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
    ? coverage.groups.flatMap((group) => group.rows).filter((row) => !row.remark && !row.ingredient.optional && row.match.status === "missing" && row.match.onList).length
    : 0;
  const canCook = ctx.enabled && Boolean(ctx.documentId);
  const madeLine = madeSummary(Number.parseInt(attributes.made ?? "", 10), attributes.last, todayDayKey());
  const cookIngredients: CookIngredient[] = groups.flatMap((group) =>
    group.items.map((ingredient) => ({
      key: ingredient.line,
      group: group.name,
      amount: amountOf(ingredient, factor, system),
      name: system === null && factor === 1 && !ingredient.quantity ? ingredient.text : ingredient.name,
      note: system === null && factor === 1 && !ingredient.quantity ? "" : noteFor(ingredient, changed),
    })),
  );
  const rowsByLine = new Map<number, CoverageRow>(
    (coverage?.groups ?? []).flatMap((group) => group.rows.map((row) => [row.ingredient.line, row] as const)),
  );

  // What the card says above its rows: the cook time and the cook log. Its own
  // "Ingredients" label goes when a heading already says so.
  const meta = [attributes.time, madeLine].filter(Boolean).join(" · ");
  const showLabel = !followsHeading;

  const menuItems: MenuItem[] = [
    ...(["written", "metric", "us"] as const).map((option) => ({
      label: option === "written" ? "Amounts as written" : option === "metric" ? "Metric" : "US units",
      icon: units === option ? <Check aria-hidden="true" /> : <span className="vault-ingredients-menu-gap" aria-hidden="true" />,
      onSelect: () => setUnits(option),
    })),
    ...(hasServes
      ? []
      : FACTORS.map((value, index) => ({
          label: value === 1 ? "Scale: as written" : `Scale: ${factorLabel(value)}`,
          icon: factorIndex === index ? <Check aria-hidden="true" /> : <span className="vault-ingredients-menu-gap" aria-hidden="true" />,
          onSelect: () => setFactorIndex(index),
          separated: index === 0,
        }))),
  ];

  const gaps = counts
    ? [counts.missing - onList > 0 ? `${counts.missing - onList} missing` : "", onList ? `${onList} on the list` : "", counts.maybe ? `${counts.maybe} to confirm` : ""].filter(Boolean)
    : [];

  return (
    <section ref={sectionRef} className="vault-pantry vault-ingredients" aria-label="Ingredients">
      <div className="vault-ingredients-head">
        {showLabel || meta ? (
          <p className="vault-ingredients-label">
            {showLabel ? "Ingredients" : null}
            {showLabel && meta ? " · " : null}
            {meta ? <span className="vault-ingredients-time">{meta}</span> : null}
          </p>
        ) : null}

        <div className="vault-ingredients-row">
          {hasServes ? (
            <div className="vault-ingredients-serves">
              <span className="vault-ingredients-serves-label">Serves</span>
              <Stepper
                value={serves}
                lessLabel="Fewer servings"
                moreLabel="More servings"
                canLess={serves > 1}
                canMore={serves < 99}
                onLess={() => setServes((value) => Math.max(1, value - 1))}
                onMore={() => setServes((value) => Math.min(99, value + 1))}
              />
            </div>
          ) : factor !== 1 ? (
            <span className="vault-ingredients-serves-label">Scaled {factorLabel(factor)}</span>
          ) : (
            <span />
          )}
          <Menu label="Units and scale" items={menuItems} />
        </div>

        {counts && kitchen ? (
          <div className="vault-ingredients-status">
            <span className="vault-ingredients-at">
              At{" "}
              {kitchens.length > 1 ? (
                <Select
                  label="Kitchen"
                  value={kitchen.id}
                  options={kitchens.map((entry) => ({ value: entry.id, label: entry.name }))}
                  onChange={(value) => setKitchenId(value)}
                  className="vault-ingredients-kitchen"
                />
              ) : (
                <strong>{kitchen.name}</strong>
              )}
            </span>
            {gaps.length > 0 ? <span className="vault-ingredients-gaps">{gaps.join(" · ")}</span> : null}
            {toList.length > 0 && kitchen.canEdit ? (
              <Button
                variant="quiet"
                className="vault-ingredients-add"
                disabled={busy}
                aria-label={`Add ${toList.length} missing to ${kitchen.name}'s list`}
                onClick={listMissing}
              >
                <ShoppingCart aria-hidden="true" />
                Add to list
              </Button>
            ) : null}
          </div>
        ) : ctx.enabled && context && kitchens.length === 0 ? (
          <p className="vault-ingredients-hint">Add a pantry to a note to see what you have for this.</p>
        ) : ctx.enabled && context && !kitchen ? (
          <div className="vault-ingredients-status">
            <span className="vault-ingredients-at">
              Check what you have at{" "}
              <Select
                label="Kitchen"
                value=""
                placeholder="Pick a kitchen"
                options={kitchens.map((entry) => ({ value: entry.id, label: entry.name }))}
                onChange={(value) => setKitchenId(value || null)}
                className="vault-ingredients-kitchen"
              />
            </span>
          </div>
        ) : null}
      </div>

      {groups.map((group, groupIndex) => (
        <div key={`${group.name ?? ""}:${groupIndex}`} className="vault-ingredients-group">
          {group.name ? <p className="vault-pantry-eyebrow">{group.name}</p> : null}
          <ul className="vault-ingredients-list">
            {group.items.map((ingredient) => {
              const row = rowsByLine.get(ingredient.line);
              if (row?.remark) {
                // A remark is read, not ticked, and never counted.
                return (
                  <li key={ingredient.line} className="vault-ingredients-item vault-ingredients-remark">
                    {ingredient.text}
                  </li>
                );
              }
              const match: IngredientMatch | null = row?.match ?? null;
              const status = match?.status ?? null;
              const done = ticked.has(ingredient.line);
              const amount = amountOf(ingredient, factor, system);
              const written = system === null && factor === 1;
              const where = status === "missing" && !match?.onList ? elsewhereFor(ingredient) : null;
              // Marks are for exceptions: what you have has none.
              const mark =
                status === "low"
                  ? { text: "low", kind: "low" }
                  : status === "missing"
                    ? match?.onList
                      ? { text: "on list", kind: "listed" }
                      : where
                        ? { text: where, kind: "elsewhere" }
                        : { text: ingredient.optional ? "optional" : "missing", kind: "missing" }
                    : null;
              return (
                <li key={ingredient.line} className={cn("vault-ingredients-item", done && "is-ticked", ingredient.optional && "is-optional")}>
                  <Checkbox
                    checked={done}
                    onChange={() => toggle(ingredient.line)}
                    className="vault-ingredients-check"
                    label={
                      <span className="vault-ingredients-line">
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
                        {mark ? <span className={cn("vault-ingredients-tag", `vault-ingredients-tag--${mark.kind}`)}>{mark.text}</span> : null}
                      </span>
                    }
                  />
                  {status === "maybe" && match?.suggestion && row ? (
                    <div className="vault-ingredients-maybe">
                      <span>Use your {match.suggestion}?</span>
                      <Button variant="primary" onClick={() => void answer(row, true)}>
                        Yes
                      </Button>
                      <Button onClick={() => void answer(row, false)}>No</Button>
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
          <Button variant="primary" onClick={openCook}>
            <Play aria-hidden="true" />
            Cook
          </Button>
          <Button onClick={openMade}>I made this</Button>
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
          busy={busy}
          onClose={() => setMadeOpen(0)}
          onApply={(result) => void finishCook(result)}
        />
      ) : null}
    </section>
  );
}
