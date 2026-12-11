/**
 * Quantities and units, shared by pantry lines and ingredient lines
 * (docs/32_KITCHEN_PLAN.md §3). Pure: no dates, no DOM.
 */

export type UnitSystem = "metric" | "us";

/** How a unit converts: within mass or volume only, never across. */
type UnitInfo = {
  canonical: string;
  dimension: "mass" | "volume" | "count";
  /** Grams or millilitres per unit, for conversion. */
  base?: number;
  system?: UnitSystem;
};

const UNITS: Record<string, UnitInfo> = {
  g: { canonical: "g", dimension: "mass", base: 1, system: "metric" },
  gram: { canonical: "g", dimension: "mass", base: 1, system: "metric" },
  grams: { canonical: "g", dimension: "mass", base: 1, system: "metric" },
  kg: { canonical: "kg", dimension: "mass", base: 1000, system: "metric" },
  mg: { canonical: "mg", dimension: "mass", base: 0.001, system: "metric" },
  oz: { canonical: "oz", dimension: "mass", base: 28.3495, system: "us" },
  ounce: { canonical: "oz", dimension: "mass", base: 28.3495, system: "us" },
  ounces: { canonical: "oz", dimension: "mass", base: 28.3495, system: "us" },
  lb: { canonical: "lb", dimension: "mass", base: 453.592, system: "us" },
  lbs: { canonical: "lb", dimension: "mass", base: 453.592, system: "us" },
  pound: { canonical: "lb", dimension: "mass", base: 453.592, system: "us" },
  pounds: { canonical: "lb", dimension: "mass", base: 453.592, system: "us" },
  ml: { canonical: "ml", dimension: "volume", base: 1, system: "metric" },
  millilitre: { canonical: "ml", dimension: "volume", base: 1, system: "metric" },
  millilitres: { canonical: "ml", dimension: "volume", base: 1, system: "metric" },
  milliliter: { canonical: "ml", dimension: "volume", base: 1, system: "metric" },
  milliliters: { canonical: "ml", dimension: "volume", base: 1, system: "metric" },
  cl: { canonical: "cl", dimension: "volume", base: 10, system: "metric" },
  dl: { canonical: "dl", dimension: "volume", base: 100, system: "metric" },
  l: { canonical: "L", dimension: "volume", base: 1000, system: "metric" },
  litre: { canonical: "L", dimension: "volume", base: 1000, system: "metric" },
  litres: { canonical: "L", dimension: "volume", base: 1000, system: "metric" },
  liter: { canonical: "L", dimension: "volume", base: 1000, system: "metric" },
  liters: { canonical: "L", dimension: "volume", base: 1000, system: "metric" },
  tsp: { canonical: "tsp", dimension: "volume", base: 4.92892 },
  teaspoon: { canonical: "tsp", dimension: "volume", base: 4.92892 },
  teaspoons: { canonical: "tsp", dimension: "volume", base: 4.92892 },
  tbsp: { canonical: "tbsp", dimension: "volume", base: 14.7868 },
  tablespoon: { canonical: "tbsp", dimension: "volume", base: 14.7868 },
  tablespoons: { canonical: "tbsp", dimension: "volume", base: 14.7868 },
  cup: { canonical: "cup", dimension: "volume", base: 236.588, system: "us" },
  cups: { canonical: "cup", dimension: "volume", base: 236.588, system: "us" },
  "fl oz": { canonical: "fl oz", dimension: "volume", base: 29.5735, system: "us" },
  clove: { canonical: "clove", dimension: "count" },
  cloves: { canonical: "clove", dimension: "count" },
  can: { canonical: "can", dimension: "count" },
  cans: { canonical: "can", dimension: "count" },
  tin: { canonical: "tin", dimension: "count" },
  tins: { canonical: "tin", dimension: "count" },
  pinch: { canonical: "pinch", dimension: "count" },
  handful: { canonical: "handful", dimension: "count" },
  handfuls: { canonical: "handful", dimension: "count" },
  slice: { canonical: "slice", dimension: "count" },
  slices: { canonical: "slice", dimension: "count" },
  sprig: { canonical: "sprig", dimension: "count" },
  sprigs: { canonical: "sprig", dimension: "count" },
  bunch: { canonical: "bunch", dimension: "count" },
  stick: { canonical: "stick", dimension: "count" },
  sticks: { canonical: "stick", dimension: "count" },
};

/** Units a pantry amount may carry right after its number (`900g`, `1.5 L`). */
const PANTRY_UNITS = new Set(["g", "kg", "mg", "oz", "lb", "ml", "cl", "dl", "L"]);

export function unitInfo(unit: string): UnitInfo | null {
  return UNITS[unit.toLowerCase()] ?? null;
}

/** The canonical spelling of a unit word, or null when it is not one. */
export function canonicalUnit(word: string): string | null {
  return unitInfo(word)?.canonical ?? null;
}

export function isPantryUnit(unit: string): boolean {
  return PANTRY_UNITS.has(unit);
}

const VULGAR: Record<string, number> = {
  "¼": 0.25, "½": 0.5, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": 0.125,
  "⅜": 0.375, "⅝": 0.625, "⅞": 0.875, "⅕": 0.2, "⅙": 1 / 6,
};

// Mixed fractions first, or "1 1/2" would read as 1 followed by "1/2".
const NUMBER = String.raw`(?:\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?(?:\s*[¼½¾⅓⅔⅛⅜⅝⅞⅕⅙])?|[¼½¾⅓⅔⅛⅜⅝⅞⅕⅙])`;

/** A number as recipes write it: `2`, `1.5`, `1,5`, `1½`, `1 1/2`, `3/4`, `½`. */
export function parseNumber(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const mixed = /^(\d+)\s+(\d+)\/(\d+)$/.exec(t);
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  const fraction = /^(\d+)\/(\d+)$/.exec(t);
  if (fraction) return Number(fraction[2]) === 0 ? null : Number(fraction[1]) / Number(fraction[2]);
  const vulgar = /^(\d+(?:[.,]\d+)?)?\s*([¼½¾⅓⅔⅛⅜⅝⅞⅕⅙])$/.exec(t);
  if (vulgar) return (vulgar[1] ? Number(vulgar[1].replace(",", ".")) : 0) + VULGAR[vulgar[2]];
  const plain = /^\d+(?:[.,]\d+)?$/.exec(t);
  return plain ? Number(t.replace(",", ".")) : null;
}

export type Quantity = { min: number; max: number };

/**
 * A leading quantity, as `2`, `1½`, `2–3`, `1-2`, `1 to 2`; returns the rest of
 * the text after it, or null when the text does not start with one.
 */
export function readLeadingQuantity(text: string): { quantity: Quantity; rest: string } | null {
  const pattern = new RegExp(String.raw`^(${NUMBER})(?:\s*(?:-|–|—|to)\s*(${NUMBER}))?(?=\s|$|[a-zA-Z(])`);
  const match = pattern.exec(text);
  if (!match) return null;
  const min = parseNumber(match[1]);
  if (min === null) return null;
  const max = match[2] ? parseNumber(match[2]) : min;
  if (max === null) return null;
  return { quantity: { min, max: Math.max(min, max) }, rest: text.slice(match[0].length).trimStart() };
}

/** A leading unit word (`g`, `tbsp`, `fl oz`, `cups`), and the text after it. */
export function readLeadingUnit(text: string): { unit: string; rest: string } | null {
  const flOz = /^fl\.?\s*oz\.?(?=\s|$|[(,])/i.exec(text);
  if (flOz) return { unit: "fl oz", rest: text.slice(flOz[0].length).trimStart() };
  const word = /^([a-zA-Z]+)\.?(?=\s|$|[(,])/.exec(text);
  if (!word) return null;
  const unit = canonicalUnit(word[1]);
  return unit ? { unit, rest: text.slice(word[0].length).trimStart() } : null;
}

const QUARTERS = ["", "¼", "½", "¾"];
const THIRDS: Record<string, string> = { "0.33": "⅓", "0.67": "⅔" };

/** A friendly number: `1½`, `⅓`, `2.4`, `250`. Fractions only for small values. */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "";
  if (value >= 20) return String(Math.round(value));
  const whole = Math.floor(value);
  const rest = value - whole;
  const third = THIRDS[rest.toFixed(2)];
  if (third) return (whole ? String(whole) : "") + third;
  const quarter = Math.round(rest * 4);
  if (Math.abs(rest - quarter / 4) < 0.04) {
    if (quarter === 4) return String(whole + 1);
    return (whole ? String(whole) : quarter === 0 ? "0" : "") + QUARTERS[quarter];
  }
  return String(Math.round(value * 10) / 10);
}

/**
 * A quantity in `unit`, converted for display in `system` (mass and volume
 * only, within their own dimension; spoons stay spoons), and pluralised.
 */
export function formatAmount(value: number, unit: string | null, system: UnitSystem): string {
  if (!unit) return formatNumber(value);
  const info = unitInfo(unit);
  if (!info || info.dimension === "count" || info.base === undefined || !info.system || info.system === system) {
    return `${formatNumber(value)} ${pluralUnit(unit, value)}`;
  }

  const base = value * info.base;
  if (info.dimension === "mass") {
    if (system === "us") {
      const pounds = base / 453.592;
      return pounds >= 0.99 ? `${formatNumber(pounds)} lb` : `${formatNumber(base / 28.3495)} oz`;
    }
    return base >= 1000 ? `${formatNumber(base / 1000)} kg` : `${Math.round(base)} g`;
  }

  if (system === "us") {
    const cups = base / 236.588;
    return cups >= 0.25 ? `${formatNumber(cups)} ${cups > 1.1 ? "cups" : "cup"}` : `${formatNumber(base / 14.7868)} tbsp`;
  }
  return base >= 1000 ? `${formatNumber(base / 1000)} L` : `${Math.round(base / 5) * 5 || Math.round(base)} ml`;
}

function pluralUnit(unit: string, value: number): string {
  if (value <= 1) return unit;
  if (["cup", "clove", "can", "tin", "slice", "sprig", "stick", "handful"].includes(unit)) return `${unit}s`;
  if (unit === "bunch") return "bunches";
  if (unit === "pinch") return "pinches";
  return unit;
}

/** Converts `value` in `from` to `to` when both are mass or both volume; else null. */
export function convert(value: number, from: string, to: string): number | null {
  const a = unitInfo(from);
  const b = unitInfo(to);
  // A unit in itself is itself, counting words too: 1 can of 2 cans.
  if (from.toLowerCase() === to.toLowerCase() || (a && b && a.canonical === b.canonical)) return value;
  if (!a || !b || a.dimension !== b.dimension || a.base === undefined || b.base === undefined) return null;
  return (value * a.base) / b.base;
}
