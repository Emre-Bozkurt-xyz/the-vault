/**
 * The kitchen rules note (docs/32_KITCHEN_PLAN.md §3.3): a hidden document
 * titled `.kitchen` in the food folder. Plain Markdown lists under four
 * headings, so it reads well on a phone and an agent can edit it by hand:
 *
 *   ## Staples
 *   - salt
 *   ## Same thing
 *   - sharp cheddar → Shredded cheese
 *   ## Not the same
 *   - cheddar ≠ Mozzarella
 *   ## Shelf life
 *   - kimchi · opened · 3 months
 *
 * Unknown headings and lines are left alone. Nothing here reads or writes a
 * document; callers pass Markdown in and get Markdown back.
 */
import { normalizeName } from "./pantry";
import { DEFAULT_STAPLES, type KitchenRules } from "./match";
import type { ShelfLife, ShelfLifeRule } from "./freshness";

export const RULES_TITLE = ".kitchen";

export type ParsedRules = KitchenRules & {
  /** User shelf-life rules, to go in front of the built-in ones. */
  shelfLife: ShelfLifeRule[];
};

type Section = "staples" | "same" | "different" | "shelf";

const SECTION_HEADINGS: Record<Section, string> = {
  staples: "Staples",
  same: "Same thing",
  different: "Not the same",
  shelf: "Shelf life",
};

export const NEW_RULES_DOC = [
  "# Kitchen rules",
  "",
  "Recipe cards and agents read this note. **Staples** are always assumed in stock. **Same thing** says what a recipe calls something you keep under another name; **Not the same** stops a suggestion. **Shelf life** overrides the built-in estimates (`name · fridge, freezer, shelf or opened · days, weeks or months`).",
  "",
  "## Staples",
  ...DEFAULT_STAPLES.filter((staple) => staple !== "pepper").map((staple) => `- ${staple}`),
  "",
  "## Same thing",
  "",
  "## Not the same",
  "",
  "## Shelf life",
  "",
].join("\n");

const HEADING = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/;
const ITEM = /^\s*[-*+]\s+(.*)$/;

function sectionOf(heading: string): Section | null {
  const text = normalizeName(heading);
  if (/staple/.test(text)) return "staples";
  if (/not the same|different|reject/.test(text)) return "different";
  if (/same|alias/.test(text)) return "same";
  if (/shelf|life|keeps/.test(text)) return "shelf";
  return null;
}

function strip(text: string): string {
  return text.replace(/\*\*|__|`/g, "").trim();
}

const STORAGE_WORDS: Record<string, keyof ShelfLife> = {
  fridge: "fridge",
  refrigerator: "fridge",
  freezer: "freezer",
  frozen: "freezer",
  shelf: "shelf",
  pantry: "shelf",
  cupboard: "shelf",
  opened: "opened",
  open: "opened",
};

/** "3 months", "10 days", "2 wk", "1 year" → days; null when unreadable. */
export function parseDuration(text: string): number | null {
  const match = /^(\d+(?:\.\d+)?)\s*(d|days?|w|wks?|weeks?|m|mos?|months?|y|yrs?|years?)?$/i.exec(text.trim());
  if (!match) return null;
  const value = Number(match[1]);
  const unit = (match[2] ?? "d").toLowerCase();
  if (unit.startsWith("w")) return Math.round(value * 7);
  if (unit.startsWith("m")) return Math.round(value * 30);
  if (unit.startsWith("y")) return Math.round(value * 365);
  return Math.round(value);
}

/** `kimchi · opened · 3 months` (or `kimchi: opened 3 months`) → a rule. */
function parseShelfLine(text: string): ShelfLifeRule | null {
  const parts = text.split(/\s*(?:·|\||:|—|–| - )\s*/).filter(Boolean);
  if (parts.length < 2) return null;
  const name = parts[0];
  const life: ShelfLife = {};
  // The rest: "opened · 3 months", "fridge 10 days", "freezer · 6 months".
  const rest = parts.slice(1).join(" ");
  const pattern = /(fridge|refrigerator|freezer|frozen|shelf|pantry|cupboard|opened|open)?\s*(\d+(?:\.\d+)?\s*[a-z]*)/gi;
  for (const match of rest.matchAll(pattern)) {
    const days = parseDuration(match[2]);
    if (days === null) continue;
    const key = STORAGE_WORDS[(match[1] ?? "").toLowerCase()] ?? "fridge";
    life[key] = days;
  }
  if (Object.keys(life).length === 0) return null;
  return { kind: name, keywords: [normalizeName(name)], life };
}

function splitPair(text: string, separators: RegExp): { from: string; to: string } | null {
  const parts = text.split(separators).map((part) => strip(part)).filter(Boolean);
  return parts.length === 2 ? { from: parts[0], to: parts[1] } : null;
}

export function parseRules(markdown: string | null | undefined): ParsedRules {
  if (markdown === null || markdown === undefined) {
    return { staples: DEFAULT_STAPLES, aliases: [], rejected: [], shelfLife: [] };
  }
  const staples: string[] = [];
  const aliases: Array<{ from: string; to: string }> = [];
  const rejected: Array<{ from: string; to: string }> = [];
  const shelfLife: ShelfLifeRule[] = [];
  let section: Section | null = null;
  let sawStaples = false;

  for (const text of markdown.split("\n")) {
    const heading = HEADING.exec(text);
    if (heading) {
      section = sectionOf(heading[1]);
      if (section === "staples") sawStaples = true;
      continue;
    }
    const item = ITEM.exec(text);
    if (!item || !section) continue;
    const value = strip(item[1]);
    if (!value) continue;
    switch (section) {
      case "staples":
        staples.push(...value.split(/\s*,\s*/).filter(Boolean));
        break;
      case "same": {
        const pair = splitPair(value, /\s*(?:→|->|=>|=)\s*/);
        if (pair) aliases.push(pair);
        break;
      }
      case "different": {
        const pair = splitPair(value, /\s*(?:≠|!=|=\/=|is not)\s*/);
        if (pair) rejected.push(pair);
        break;
      }
      case "shelf": {
        const rule = parseShelfLine(value);
        if (rule) shelfLife.push(rule);
        break;
      }
    }
  }

  // A note without a Staples section keeps the defaults; an empty one means none.
  return { staples: sawStaples ? staples : DEFAULT_STAPLES, aliases, rejected, shelfLife };
}

/**
 * `markdown` with `line` added at the end of `section`, creating the section
 * at the end of the note when it is missing. Returns the input when an equal
 * line (case ignored) is already there.
 */
function addToSection(markdown: string, section: Section, line: string): string {
  const lines = markdown.split("\n");
  let start = -1;
  let end = lines.length;
  for (let at = 0; at < lines.length; at += 1) {
    const heading = HEADING.exec(lines[at]);
    if (!heading) continue;
    if (start !== -1) {
      end = at;
      break;
    }
    if (sectionOf(heading[1]) === section) start = at;
  }

  const entry = `- ${line}`;
  if (start === -1) {
    const trimmed = markdown.replace(/\s+$/, "");
    return `${trimmed}${trimmed ? "\n\n" : ""}## ${SECTION_HEADINGS[section]}\n${entry}\n`;
  }

  const existing = lines.slice(start + 1, end).map((text) => normalizeName(text.replace(/^\s*[-*+]\s+/, "")));
  if (existing.includes(normalizeName(line))) return markdown;

  // After the section's last list item, or right under its heading.
  let insertAt = start + 1;
  for (let at = start + 1; at < end; at += 1) {
    if (ITEM.test(lines[at])) insertAt = at + 1;
  }
  lines.splice(insertAt, 0, entry);
  return lines.join("\n");
}

/** Removes a pair from a section, both directions of separator spelling. */
function removePair(markdown: string, section: Section, from: string, to: string): string {
  const lines = markdown.split("\n");
  let current: Section | null = null;
  const fromKey = normalizeName(from);
  const toKey = normalizeName(to);
  return lines
    .filter((text) => {
      const heading = HEADING.exec(text);
      if (heading) {
        current = sectionOf(heading[1]);
        return true;
      }
      const item = ITEM.exec(text);
      if (!item || current !== section) return true;
      const pair = splitPair(strip(item[1]), section === "same" ? /\s*(?:→|->|=>|=)\s*/ : /\s*(?:≠|!=|=\/=|is not)\s*/);
      return !(pair && normalizeName(pair.from) === fromKey && normalizeName(pair.to) === toKey);
    })
    .join("\n");
}

/** Records that the recipe's `from` is the pantry's `to` (or is not). */
export function rememberMatch(markdown: string, from: string, to: string, same: boolean): string {
  const cleanFrom = strip(from);
  const cleanTo = strip(to);
  if (same) {
    const without = removePair(markdown, "different", cleanFrom, cleanTo);
    return addToSection(without, "same", `${cleanFrom} → ${cleanTo}`);
  }
  const without = removePair(markdown, "same", cleanFrom, cleanTo);
  return addToSection(without, "different", `${cleanFrom} ≠ ${cleanTo}`);
}

export function addStaple(markdown: string, name: string): string {
  return addToSection(markdown, "staples", strip(name));
}

/*
 * The waste log (plan §10 slice 9): what was thrown away, one line each under
 * `## Tossed` in the same note, so agents read it like everything else:
 *
 *   ## Tossed
 *   - 2026-12-09 · Spinach · Ems
 */

export type WasteEntry = { day: string; name: string; kitchen: string };

const WASTE_HEADING = "Tossed";
const WASTE_LINE = /^\s*[-*+]\s+(\d{4}-\d{2}-\d{2})\s*·\s*(.+?)\s*(?:·\s*(.+?)\s*)?$/;

function isWasteHeading(text: string): boolean {
  const heading = HEADING.exec(text);
  return Boolean(heading && /^toss|^waste|thrown/i.test(heading[1].trim()));
}

function wasteLine(entry: WasteEntry): string {
  return `- ${entry.day} · ${strip(entry.name)} · ${strip(entry.kitchen)}`;
}

export function parseWaste(markdown: string | null | undefined): WasteEntry[] {
  const entries: WasteEntry[] = [];
  let inside = false;
  for (const text of (markdown ?? "").split("\n")) {
    if (HEADING.test(text)) {
      inside = isWasteHeading(text);
      continue;
    }
    const match = inside ? WASTE_LINE.exec(text) : null;
    if (match) entries.push({ day: match[1], name: match[2], kitchen: match[3] ?? "" });
  }
  return entries;
}

/** `markdown` with `entries` at the end of the Tossed section (made when missing). */
export function logWaste(markdown: string, entries: readonly WasteEntry[]): string {
  if (entries.length === 0) return markdown;
  const lines = markdown.split("\n");
  const start = lines.findIndex(isWasteHeading);
  const added = entries.map(wasteLine);
  if (start === -1) {
    const trimmed = markdown.replace(/\s+$/, "");
    return `${trimmed}${trimmed ? "\n\n" : ""}## ${WASTE_HEADING}\n${added.join("\n")}\n`;
  }
  let end = lines.length;
  for (let at = start + 1; at < lines.length; at += 1) {
    if (HEADING.test(lines[at])) {
      end = at;
      break;
    }
  }
  let insertAt = start + 1;
  for (let at = start + 1; at < end; at += 1) {
    if (ITEM.test(lines[at])) insertAt = at + 1;
  }
  lines.splice(insertAt, 0, ...added);
  return lines.join("\n");
}

/** Takes back the latest line for `entry` (an Undo), if there is one. */
export function unlogWaste(markdown: string, entry: WasteEntry): string {
  const lines = markdown.split("\n");
  const want = wasteLine(entry);
  let inside = false;
  let found = -1;
  lines.forEach((text, at) => {
    if (HEADING.test(text)) inside = isWasteHeading(text);
    else if (inside && text.trim() === want) found = at;
  });
  if (found === -1) return markdown;
  lines.splice(found, 1);
  return lines.join("\n");
}

export type WasteSummary = {
  /** Tossed so far this calendar month, and in the month before. */
  thisMonth: number;
  lastMonth: number;
  /** The most often tossed things over the last three months, most first. */
  often: Array<{ name: string; count: number }>;
};

export function wasteSummary(entries: readonly WasteEntry[], today: string): WasteSummary {
  const month = today.slice(0, 7);
  const [year, monthNumber] = month.split("-").map(Number);
  const previous = monthNumber === 1 ? `${year - 1}-12` : `${year}-${String(monthNumber - 1).padStart(2, "0")}`;
  const startMonth = monthNumber - 2;
  const since =
    startMonth > 0 ? `${year}-${String(startMonth).padStart(2, "0")}` : `${year - 1}-${String(startMonth + 12).padStart(2, "0")}`;
  const counts = new Map<string, { name: string; count: number }>();
  for (const entry of entries) {
    if (entry.day.slice(0, 7) < since || entry.day > today) continue;
    const key = normalizeName(entry.name);
    const found = counts.get(key);
    if (found) found.count += 1;
    else counts.set(key, { name: entry.name, count: 1 });
  }
  return {
    thisMonth: entries.filter((entry) => entry.day.startsWith(month)).length,
    lastMonth: entries.filter((entry) => entry.day.startsWith(previous)).length,
    often: [...counts.values()].filter((entry) => entry.count > 1).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 3),
  };
}
