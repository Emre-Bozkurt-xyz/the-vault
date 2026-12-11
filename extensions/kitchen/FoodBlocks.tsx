"use client";

import { Check, Clock, Snowflake, Trash2, Users } from "lucide-react";
import { useEffect, useState, type MouseEvent, type ReactNode } from "react";

import type { BlockProps } from "@/lib/extension-api";
import { todayDayKey } from "@/lib/extension-api/dates";
import { navigateWorkspace, showToast, useExtensionAction, type ExtensionActionOutcome } from "@/lib/extension-api/react";
import { cn } from "@/lib/utils";

import { madeSummary } from "./lib/cook";
import type { Dashboard, DashboardRecipe, DashboardUseSoonItem } from "./lib/dashboard";
import { freshnessLabel, KITCHEN_CHANGED } from "./lib/freshness";
import { Ring } from "./Ring";
import { Button, Chip, Menu, Row, WORDS, type MenuItem } from "./ui";

/*
 * The `Food` dashboard blocks (docs/32_KITCHEN_PLAN.md §5.7). Every block on
 * a page reads one snapshot from `vault.kitchen.dashboard`; a change made from
 * one block (or coming back to the tab) refreshes them all.
 */

type Ctx = BlockProps["ctx"];
type Run = (input?: unknown) => Promise<ExtensionActionOutcome>;

// ---------------------------------------------------------------------------
// One shared snapshot per page

const FRESH_FOR_MS = 4_000;
const REFRESH_AFTER_MS = 15_000;
const cache = new Map<string, { at: number; promise: Promise<ExtensionActionOutcome> }>();
const listeners = new Set<() => void>();
let lastLoad = 0;

function loadDashboard(run: Run, kitchen: string | null): Promise<ExtensionActionOutcome> {
  const today = todayDayKey();
  const key = `${kitchen ?? ""}|${today}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < FRESH_FOR_MS) return hit.promise;
  lastLoad = Date.now();
  const promise = run({ today, ...(kitchen ? { kitchen } : {}) });
  cache.set(key, { at: lastLoad, promise });
  return promise;
}

/** Every dashboard block on the page loads again. */
function refreshDashboards() {
  cache.clear();
  for (const listener of listeners) listener();
}

type Loaded = { data: Dashboard | null; error: string | null };

function useDashboard(ctx: Ctx, kitchen: string | null) {
  const run = useExtensionAction(ctx, "vault.kitchen.dashboard");
  const live = ctx.enabled && ctx.surface === "workspace";
  const [generation, setGeneration] = useState(0);
  const [loaded, setLoaded] = useState<Loaded>({ data: null, error: null });

  useEffect(() => {
    if (!live) return;
    const listener = () => setGeneration((value) => value + 1);
    listeners.add(listener);
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastLoad > REFRESH_AFTER_MS) refreshDashboards();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    // A pantry on the page saved something on the server (a toss, a Read-mode edit).
    window.addEventListener(KITCHEN_CHANGED, refreshDashboards);
    return () => {
      listeners.delete(listener);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener(KITCHEN_CHANGED, refreshDashboards);
    };
  }, [live]);

  useEffect(() => {
    if (!live) return;
    let cancelled = false;
    void loadDashboard(run, kitchen).then((outcome) => {
      if (cancelled) return;
      setLoaded(
        outcome.ok
          ? { data: (outcome.data as Dashboard | undefined) ?? null, error: null }
          : { data: null, error: outcome.error },
      );
    });
    return () => {
      cancelled = true;
    };
  }, [live, run, kitchen, generation]);

  return loaded;
}

// ---------------------------------------------------------------------------
// Shared pieces

function openDocument(event: MouseEvent<HTMLAnchorElement>, documentId: string) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  navigateWorkspace(`/docs/${documentId}`);
}

function DocLink({ documentId, className, children, label }: { documentId: string; className?: string; children: ReactNode; label?: string }) {
  return (
    <a href={`/docs/${documentId}`} className={className} aria-label={label} onClick={(event) => openDocument(event, documentId)}>
      {children}
    </a>
  );
}

/** What a block shows before it has data, or where it cannot have any. */
function Shell({ ctx, label, loaded, children }: { ctx: Ctx; label: string; loaded: Loaded; children: (data: Dashboard) => ReactNode }) {
  let body: ReactNode;
  if (ctx.surface !== "workspace") {
    body = <p className="vault-food-note">{label} shows each reader&apos;s own kitchens, in their workspace.</p>;
  } else if (!ctx.enabled) {
    body = <p className="vault-food-note">Turn on Kitchen in Settings → Extensions to see {label.toLowerCase()} here.</p>;
  } else if (loaded.error) {
    body = <p className="vault-food-note">Couldn&apos;t load your kitchens: {loaded.error}</p>;
  } else if (!loaded.data) {
    body = <div className="vault-food-loading" aria-label={`Loading ${label.toLowerCase()}`} />;
  } else {
    return <>{children(loaded.data)}</>;
  }
  return (
    <section className="vault-food" aria-label={label}>
      {body}
    </section>
  );
}

function numberAttribute(value: string | undefined, fallback: number, max: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, max) : fallback;
}

/** A stable tint per title, so a recipe keeps its colour. */
function tintOf(title: string): number {
  let hash = 0;
  for (const char of title) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash % 6;
}

/** The recipe's photo; without one, its initial on its tint (or nothing, where the parent is tinted). */
function RecipeImage({ recipe, className, initial = true }: { recipe: DashboardRecipe; className: string; initial?: boolean }) {
  const [failed, setFailed] = useState<string | null>(null);
  const fallback = initial ? (
    <span className={cn(className, `vault-food-tint--${tintOf(recipe.title)}`)} aria-hidden="true">
      {recipe.title.charAt(0)}
    </span>
  ) : null;
  if (!recipe.image || failed === recipe.image) return fallback;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={(image) => {
        if (image?.complete && image.naturalWidth === 0) setFailed(recipe.image);
      }}
      className={cn(className, "vault-food-image")}
      src={recipe.image}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setFailed(recipe.image)}
    />
  );
}

function madeLabel(recipe: DashboardRecipe, today: string): string {
  const summary = madeSummary(recipe.made, recipe.last, today);
  return summary ? `m${summary.slice(1)}` : "not made yet";
}

// ---------------------------------------------------------------------------
// :::kitchens

export function KitchensBlock({ ctx }: BlockProps) {
  const loaded = useDashboard(ctx, null);
  const setCurrent = useExtensionAction(ctx, "vault.kitchen.setCurrentKitchen");
  const [busy, setBusy] = useState<string | null>(null);

  const pick = (id: string) => {
    setBusy(id);
    void setCurrent({ kitchen: id }).then(() => {
      setBusy(null);
      refreshDashboards();
    });
  };

  return (
    <Shell ctx={ctx} label="Kitchens" loaded={loaded}>
      {(data) => (
        <section className="vault-food" aria-label="Kitchens">
          {data.kitchens.length === 0 ? (
            <p className="vault-food-empty">
              No kitchens yet. Type <code>/pantry</code> in a document in your Food folder to start one.
            </p>
          ) : (
            <ul className="vault-food-kitchens">
              {data.kitchens.map((kitchen) => {
                const here = kitchen.id === data.current;
                // Only what is not zero: a calm kitchen has just its name.
                const facts = [
                  kitchen.toBuy > 0 ? `${kitchen.toBuy} to buy` : "",
                  kitchen.useSoon > 0 ? `${kitchen.useSoon} to use soon` : "",
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <Row
                    key={kitchen.id}
                    className={cn("vault-food-kitchen", here && "vault-food-kitchen--here")}
                    title={
                      <DocLink documentId={kitchen.documentId} className="vault-food-kitchen-name">
                        {kitchen.name}
                      </DocLink>
                    }
                    detail={facts || undefined}
                    trailing={
                      here ? (
                        <span className="vault-food-here">
                          <span className="vault-food-here-dot" aria-hidden="true" />
                          You&apos;re here
                        </span>
                      ) : (
                        <Chip disabled={busy !== null} onClick={() => pick(kitchen.id)}>
                          I&apos;m here now
                        </Chip>
                      )
                    }
                  />
                );
              })}
            </ul>
          )}
        </section>
      )}
    </Shell>
  );
}

// ---------------------------------------------------------------------------
// :::use-soon

/** The waste log, in a sentence: how much was tossed, and what keeps going off. */
function WasteLine({ waste }: { waste: Dashboard["waste"] }) {
  if (!waste || (!waste.thisMonth && !waste.lastMonth)) return null;
  const count = (n: number) => (n === 1 ? "1 thing" : `${n} things`);
  const often = waste.often.map((entry) => entry.name);
  return (
    <p className="vault-food-waste">
      Tossed {waste.thisMonth ? count(waste.thisMonth) : "nothing"} this month
      {waste.lastMonth ? ` · ${waste.lastMonth} last month` : ""}.
      {often.length ? ` ${often.join(", ")} ${often.length === 1 ? "keeps" : "keep"} going to waste.` : ""}
    </p>
  );
}

export function UseSoonBlock({ ctx, attributes }: BlockProps) {
  const loaded = useDashboard(ctx, null);
  const quick = useExtensionAction(ctx, "vault.kitchen.quickStock");
  const restore = useExtensionAction(ctx, "vault.kitchen.restoreKitchen");
  const limit = numberAttribute(attributes.limit, 3, 50);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [pending, setPending] = useState<string | null>(null);

  const act = (kitchenId: string, item: DashboardUseSoonItem, action: "used" | "freeze" | "toss") => {
    setPending(`${kitchenId}:${item.ref.line}`);
    void quick({ kitchen: kitchenId, ref: item.ref, action, today: todayDayKey() }).then((outcome) => {
      setPending(null);
      refreshDashboards();
      if (!outcome.ok) {
        showToast({ message: outcome.error, tone: "error" });
        return;
      }
      const change = outcome.data as
        | { kitchen: string; before: string; after: string; tossed: { day: string; name: string; kitchen: string } | null }
        | null
        | undefined;
      showToast({
        message: outcome.message ?? "Done",
        undo: change
          ? () =>
              restore(change).then((result) => {
                refreshDashboards();
                if (!result.ok) showToast({ message: result.error, tone: "error" });
              })
          : undefined,
      });
    });
  };

  return (
    <Shell ctx={ctx} label="Use soon" loaded={loaded}>
      {(data) => (
        <section className="vault-food" aria-label="Use soon">
          {data.useSoon.length === 0 ? (
            <p className="vault-food-empty vault-food-empty--good">
              <Check aria-hidden="true" /> Nothing needs using soon.
            </p>
          ) : (
            data.useSoon.map((group) => {
              const open = expanded.has(group.kitchenId);
              const shown = open ? group.items : group.items.slice(0, limit);
              const hidden = group.items.length - limit;
              return (
                <div key={group.kitchenId} className="vault-food-group">
                  <p className="vault-food-eyebrow">{group.kitchen}</p>
                  <ul className="vault-food-soon">
                    {shown.map((item) => {
                      const busy = pending === `${group.kitchenId}:${item.ref.line}`;
                      const menu: MenuItem[] = [
                        ...(item.freezeTo
                          ? [{ label: "Freeze", icon: <Snowflake aria-hidden="true" />, onSelect: () => act(group.kitchenId, item, "freeze") }]
                          : []),
                        { label: WORDS.tossed, icon: <Trash2 aria-hidden="true" />, onSelect: () => act(group.kitchenId, item, "toss") },
                      ];
                      return (
                        <Row
                          key={`${item.ref.line}:${item.ref.raw}`}
                          className={cn("vault-food-soon-row", busy && "vault-food-busy")}
                          leading={<Ring freshness={item.freshness} />}
                          title={
                            <>
                              {item.name}
                              {item.location ? <span className="vault-food-muted"> · {item.location}</span> : null}
                            </>
                          }
                          trailing={
                            <>
                              <span className={cn("vault-food-state", `vault-food-state--${item.freshness.state}`)}>
                                {freshnessLabel(item.freshness)}
                              </span>
                              {group.canEdit ? (
                                <>
                                  <Button className="vault-food-used" disabled={busy} onClick={() => act(group.kitchenId, item, "used")}>
                                    {WORDS.usedUp}
                                  </Button>
                                  <Menu label={`More for ${item.name}`} items={menu} />
                                </>
                              ) : null}
                            </>
                          }
                        />
                      );
                    })}
                  </ul>
                  {hidden > 0 ? (
                    <button
                      type="button"
                      className="vault-food-more"
                      aria-expanded={open}
                      onClick={() =>
                        setExpanded((current) => {
                          const next = new Set(current);
                          if (next.has(group.kitchenId)) next.delete(group.kitchenId);
                          else next.add(group.kitchenId);
                          return next;
                        })
                      }
                    >
                      {open ? "Show fewer" : `${hidden} more`}
                    </button>
                  ) : null}
                </div>
              );
            })
          )}
          <WasteLine waste={data.waste} />
        </section>
      )}
    </Shell>
  );
}

// ---------------------------------------------------------------------------
// :::shopping

/**
 * Every kitchen's shopping list (docs/33_KITCHEN_POLISH_PLAN.md §4.6): the
 * same lines as each pantry's list, one section per kitchen, tickable here
 * (written to that pantry as `:got`), so one trip can cover both homes.
 * Putting away happens in each pantry, where a new thing's place can be asked.
 */
export function ShoppingBlock({ ctx }: BlockProps) {
  const loaded = useDashboard(ctx, null);
  const tick = useExtensionAction(ctx, "vault.kitchen.shopTick");
  // Ticks show at once; the next snapshot replaces them.
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [pending, setPending] = useState<string | null>(null);

  const toggle = (kitchenId: string, item: Dashboard["shopping"][number]["items"][number], got: boolean) => {
    const key = `${kitchenId}:${item.ref.raw}`;
    setTicks((value) => ({ ...value, [key]: got }));
    setPending(key);
    void tick({ kitchen: kitchenId, ref: item.ref, got }).then((outcome) => {
      setPending(null);
      if (!outcome.ok) {
        setTicks((value) => {
          const next = { ...value };
          delete next[key];
          return next;
        });
        showToast({ message: outcome.error, tone: "error" });
      }
      refreshDashboards();
    });
  };

  return (
    <Shell ctx={ctx} label="Shopping" loaded={loaded}>
      {(data) => (
        <section className="vault-food" aria-label="Shopping">
          {data.shopping.length === 0 ? (
            <p className="vault-food-empty vault-food-empty--good">
              <Check aria-hidden="true" /> Nothing on the shopping lists.
            </p>
          ) : (
            data.shopping.map((list) => {
              const gotOf = (item: (typeof list.items)[number]) => ticks[`${list.kitchenId}:${item.ref.raw}`] ?? item.got;
              const inBasket = list.items.filter(gotOf).length;
              return (
                <div key={list.kitchenId} className="vault-food-group">
                  <DocLink documentId={list.documentId} className="vault-food-eyebrow vault-food-eyebrow-link">
                    {list.kitchen}
                  </DocLink>
                  <ul className="vault-food-shop" aria-label={`${list.kitchen} shopping list`}>
                    {list.items.map((item) => {
                      const got = gotOf(item);
                      const key = `${list.kitchenId}:${item.ref.raw}`;
                      const label = `${item.amount ? `${item.amount} ` : ""}${item.name}`;
                      const detail = [item.note, item.elsewhere.length ? `${item.elsewhere.join(", ")} has some` : null].filter(Boolean).join(" · ");
                      return (
                        <Row
                          key={key}
                          className={cn("vault-food-shop-row", got && "is-got", pending === key && "vault-food-busy")}
                          pressed={list.canEdit ? got : undefined}
                          openLabel={label}
                          onOpen={list.canEdit ? () => toggle(list.kitchenId, item, !got) : undefined}
                          leading={<span className="vault-pantry-check">{got ? <Check aria-hidden="true" /> : null}</span>}
                          title={
                            <>
                              {item.amount ? <span className="vault-food-shop-amount">{item.amount} </span> : null}
                              {item.name}
                            </>
                          }
                          detail={detail || null}
                        />
                      );
                    })}
                  </ul>
                  {inBasket > 0 ? (
                    <DocLink documentId={list.documentId} className="vault-food-more">
                      Put away {inBasket} in {list.kitchen}
                    </DocLink>
                  ) : null}
                </div>
              );
            })
          )}
        </section>
      )}
    </Shell>
  );
}

// ---------------------------------------------------------------------------
// :::cookable

function CoverageBar({ have, needed }: { have: number; needed: number }) {
  return (
    <span className="vault-food-bar" aria-hidden="true">
      <span style={{ width: `${needed ? (have / needed) * 100 : 0}%` }} />
    </span>
  );
}

export function CookableBlock({ ctx, attributes }: BlockProps) {
  const ref = attributes.kitchen && attributes.kitchen !== "current" ? attributes.kitchen : null;
  const loaded = useDashboard(ctx, ref);
  const setCurrent = useExtensionAction(ctx, "vault.kitchen.setCurrentKitchen");
  const limit = numberAttribute(attributes.limit, 5, 30);

  return (
    <Shell ctx={ctx} label="Recipes to cook" loaded={loaded}>
      {(data) => {
        const withCards = data.recipes.filter((recipe) => recipe.needed > 0);
        // A recipe this kitchen has nothing for is shopping, not cooking.
        const recipes = withCards.filter((recipe) => recipe.have > 0).slice(0, limit);
        return (
          <section className="vault-food" aria-label="Recipes to cook">
            {!data.kitchen ? (
              data.kitchens.length === 0 ? (
                <p className="vault-food-empty">Add a kitchen to see what you can cook.</p>
              ) : (
                <div className="vault-food-pick">
                  <p className="vault-food-empty">Where are you cooking?</p>
                  <div className="vault-food-chips">
                    {data.kitchens.map((kitchen) => (
                      <button
                        key={kitchen.id}
                        type="button"
                        className="vault-food-chip"
                        onClick={() => void setCurrent({ kitchen: kitchen.id }).then(refreshDashboards)}
                      >
                        {kitchen.name}
                      </button>
                    ))}
                  </div>
                </div>
              )
            ) : withCards.length === 0 ? (
              <p className="vault-food-empty">
                No recipes with an ingredient card yet. Type <code>/ingredients</code> in a recipe to add one.
              </p>
            ) : recipes.length === 0 ? (
              <p className="vault-food-empty">
                {data.kitchen.name} has nothing for your recipes yet.
              </p>
            ) : (
              <>
                <p className="vault-food-caption">
                  At <strong>{data.kitchen.name}</strong>, ranked by what you have and what needs using
                </p>
                <ul className="vault-food-cookable">
                  {recipes.map((recipe) => {
                    const shown = recipe.missing.slice(0, 2);
                    const more = recipe.missing.length - shown.length;
                    return (
                      <li key={recipe.documentId}>
                        <DocLink documentId={recipe.documentId} className="vault-food-cook">
                          <RecipeImage recipe={recipe} className="vault-food-cook-tile" />
                          <span className="vault-food-cook-body">
                            <span className="vault-food-cook-top">
                              <span className="vault-food-cook-title">{recipe.title}</span>
                              <span className="vault-food-muted">
                                {recipe.have === recipe.needed ? "Everything" : `${recipe.have} of ${recipe.needed}`}
                              </span>
                            </span>
                            <CoverageBar have={recipe.have} needed={recipe.needed} />
                            {recipe.usesSoon.length || shown.length ? (
                              <span className="vault-food-chips">
                                {recipe.usesSoon.length ? (
                                  <span className="vault-food-tag vault-food-tag--soon">
                                    Uses {recipe.usesSoon.slice(0, 2).join(", ").toLowerCase()}
                                  </span>
                                ) : null}
                                {shown.length ? <span className="vault-food-needs">Needs </span> : null}
                                {shown.map((name) => (
                                  <span key={name} className="vault-food-tag">
                                    {name}
                                  </span>
                                ))}
                                {more > 0 ? <span className="vault-food-tag">+{more}</span> : null}
                              </span>
                            ) : null}
                          </span>
                        </DocLink>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </section>
        );
      }}
    </Shell>
  );
}

// ---------------------------------------------------------------------------
// :::recipes

export function RecipesBlock({ ctx, attributes }: BlockProps) {
  const loaded = useDashboard(ctx, null);
  const pinned = attributes.folder?.trim() || null;
  const [filter, setFilter] = useState<string | null>(null);

  return (
    <Shell ctx={ctx} label="Recipes" loaded={loaded}>
      {(data) => {
        const inScope = pinned
          ? data.recipes.filter((recipe) => recipe.folder?.toLowerCase() === pinned.toLowerCase())
          : data.recipes;
        const folders = [...new Set(inScope.map((recipe) => recipe.folder).filter((folder): folder is string => Boolean(folder)))].sort(
          (a, b) => a.localeCompare(b),
        );
        const active = filter && folders.includes(filter) ? filter : null;
        const shown = [...(active ? inScope.filter((recipe) => recipe.folder === active) : inScope)].sort((a, b) =>
          a.title.localeCompare(b.title),
        );
        return (
          <section className="vault-food" aria-label="Recipes">
            {folders.length > 1 ? (
              <div className="vault-food-filters" role="group" aria-label="Filter recipes">
                {[null, ...folders].map((folder) => (
                  <button
                    key={folder ?? "all"}
                    type="button"
                    aria-pressed={active === folder}
                    className={cn("vault-food-filter", active === folder && "vault-food-filter--on")}
                    onClick={() => setFilter(folder)}
                  >
                    {folder ?? "All"}
                  </button>
                ))}
              </div>
            ) : null}
            {shown.length === 0 ? (
              <p className="vault-food-empty">
                No recipes{pinned ? ` in ${pinned}` : ""} yet. A recipe is any document with an ingredient card (
                <code>/ingredients</code>).
              </p>
            ) : (
              <ul className="vault-food-gallery">
                {shown.map((recipe) => {
                  const full = recipe.needed > 0 && recipe.have === recipe.needed;
                  // Two facts at most: what you have of it, then how long and how many, else how often it was made.
                  const facts: ReactNode[] = [
                    data.kitchen && recipe.needed > 0 ? (
                      <span key="cover" className={cn("vault-food-cover", full && "vault-food-cover--full")}>
                        {full ? `Everything at ${data.kitchen.name}` : `${recipe.have} of ${recipe.needed} at ${data.kitchen.name}`}
                      </span>
                    ) : null,
                    recipe.time || recipe.serves ? (
                      <span key="facts" className="vault-food-recipe-facts">
                        {recipe.time ? (
                          <span>
                            <Clock aria-hidden="true" /> {recipe.time}
                          </span>
                        ) : null}
                        {recipe.serves ? (
                          <span>
                            <Users aria-hidden="true" /> {recipe.serves}
                          </span>
                        ) : null}
                      </span>
                    ) : null,
                    recipe.made > 0 ? (
                      <span key="made" className="vault-food-muted">
                        {madeLabel(recipe, data.today).replace(/ · last.*$/, "")}
                      </span>
                    ) : null,
                  ]
                    .filter(Boolean)
                    .slice(0, 2);
                  return (
                    <li key={recipe.documentId}>
                      <DocLink documentId={recipe.documentId} className="vault-food-recipe">
                        <RecipeImage recipe={recipe} className="vault-food-recipe-tile" />
                        <span className="vault-food-recipe-meta">
                          <span className="vault-food-recipe-title">{recipe.title}</span>
                          {facts}
                        </span>
                      </DocLink>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      }}
    </Shell>
  );
}
