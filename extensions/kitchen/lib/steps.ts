/**
 * A recipe's steps for cook mode (docs/32_KITCHEN_PLAN.md §5.6): the first
 * numbered list after the ingredient card, or the items or paragraphs under a
 * "Steps" / "Method" / "Instructions" heading. Steps stay ordinary Markdown;
 * this only reads them. Times in a step ("20–25 minutes") become timers.
 */
import { findBlocks } from "./blocks";
import { coreWords, headOf } from "./match";

const ORDERED = /^\s{0,3}\d+[.)]\s+(.*)$/;
const BULLET = /^\s{0,3}[-*+]\s+(?:\[[ xX]\]\s+)?(.*)$/;
const HEADING = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/;
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const STEPS_HEADING = /\b(steps?|method|instructions?|directions?|preparation|how to make)\b/i;

/** Inline Markdown down to text: emphasis, code, links, images, escapes. */
export function plainText(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\\([\\`*_{}[\]()#+\-.!~>])/g, "$1")
    .trim();
}

/** Consecutive items matching `item` from `start`, joining continuation lines. */
function readList(lines: readonly string[], start: number, item: RegExp): string[] {
  const steps: string[] = [];
  for (let at = start; at < lines.length; at += 1) {
    const text = lines[at];
    const match = item.exec(text);
    if (match) {
      steps.push(match[1]);
      continue;
    }
    if (!text.trim()) {
      // A blank line ends the list unless another item follows it.
      const next = lines.slice(at + 1).find((line) => line.trim());
      if (next && item.test(next)) continue;
      break;
    }
    if (HEADING.test(text) || FENCE.test(text) || /^\s{0,3}:::/.test(text)) break;
    if (steps.length && /^\s+\S/.test(text)) {
      steps[steps.length - 1] += ` ${text.trim()}`;
      continue;
    }
    break;
  }
  return steps.map(plainText).filter(Boolean);
}

/** Steps after line `after` (0-based) of `markdown`. */
export function stepsAfter(markdown: string, after: number): string[] {
  const lines = markdown.split("\n");
  let fence = false;

  // The first numbered list after the card.
  for (let at = after + 1; at < lines.length; at += 1) {
    if (FENCE.test(lines[at])) fence = !fence;
    if (fence) continue;
    if (/^\s{0,3}:::\s*ingredients\b/i.test(lines[at])) break;
    if (ORDERED.test(lines[at])) return readList(lines, at, ORDERED);
  }

  // Else what a steps heading holds: its list items, or its paragraphs.
  for (let at = after + 1; at < lines.length; at += 1) {
    const heading = HEADING.exec(lines[at]);
    if (!heading || !STEPS_HEADING.test(heading[1])) continue;
    const first = lines.findIndex((line, index) => index > at && line.trim() !== "");
    if (first === -1) return [];
    if (BULLET.test(lines[first])) return readList(lines, first, BULLET);
    const paragraphs: string[] = [];
    let current: string[] = [];
    for (let line = first; line < lines.length && !HEADING.test(lines[line]); line += 1) {
      if (lines[line].trim()) current.push(lines[line].trim());
      else if (current.length) {
        paragraphs.push(current.join(" "));
        current = [];
      }
    }
    if (current.length) paragraphs.push(current.join(" "));
    return paragraphs.map(plainText).filter(Boolean);
  }

  return [];
}

/** The steps for ingredient card `index` in `markdown`. */
export function stepsForCard(markdown: string, index: number): string[] {
  const block = findBlocks(markdown, "ingredients")[index];
  return block ? stepsAfter(markdown, block.close) : [];
}

/** The card whose body is `body` (index 0 when none matches, or -1 without cards). */
export function cardIndexOf(markdown: string, body: string): number {
  const blocks = findBlocks(markdown, "ingredients");
  if (blocks.length === 0) return -1;
  const exact = blocks.findIndex((block) => block.body === body);
  if (exact !== -1) return exact;
  const trimmed = body.trim();
  const close = blocks.findIndex((block) => block.body.trim() === trimmed);
  return close === -1 ? 0 : close;
}

export type StepTimer = {
  /** As written: "20–25 minutes". */
  label: string;
  /** For the chip: "20 min", "35–40 min", "1 h 30 min". */
  short: string;
  /** Seconds for the timer: the lower end of a range. */
  seconds: number;
};

const DURATION =
  /\b(\d+(?:[.,]\d+)?|an?|one|half an?)(?:\s*(?:-|–|—|to)\s*(\d+(?:[.,]\d+)?))?\s*(seconds?|secs?|minutes?|mins?|hours?|hrs?)\b/gi;

function amountOf(text: string): number {
  const lower = text.toLowerCase();
  if (lower === "a" || lower === "an" || lower === "one") return 1;
  if (lower.startsWith("half")) return 0.5;
  return Number(lower.replace(",", "."));
}

/** The times a step mentions, as timers ("Bake 20–25 minutes" → 20 min). */
export function timersIn(step: string): StepTimer[] {
  const timers: StepTimer[] = [];
  for (const match of step.matchAll(DURATION)) {
    const unit = match[3].toLowerCase();
    const scale = unit.startsWith("h") ? 3600 : unit.startsWith("m") ? 60 : 1;
    const seconds = Math.round(amountOf(match[1]) * scale);
    if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 24 * 3600) continue;
    timers.push({ label: match[0].trim(), short: shortDuration(match, seconds), seconds });
  }
  return timers;
}

/** "20 min", "35–40 min", "45 sec", "1 h 30 min": what a timer chip says. */
function shortDuration(match: RegExpMatchArray, seconds: number): string {
  const unit = match[3].toLowerCase();
  const word = unit.startsWith("h") ? "h" : unit.startsWith("m") ? "min" : "sec";
  const low = amountOf(match[1]);
  const high = match[2] ? amountOf(match[2]) : null;
  const wholeNumber = (value: number) => Number.isInteger(value);
  // "half an hour" or "1.5 hours" read better in minutes.
  if (word === "h" && !(wholeNumber(low) && (high === null || wholeNumber(high)))) {
    const minutes = Math.round(seconds / 60);
    const top = high === null ? null : Math.round(high * 60);
    return top === null ? minutesWords(minutes) : `${minutes}–${top} min`;
  }
  const number = (value: number) => String(Math.round(value * 100) / 100);
  return high === null ? `${number(low)} ${word}` : `${number(low)}–${number(high)} ${word}`;
}

function minutesWords(minutes: number): string {
  return minutes >= 60 && minutes % 60 !== 0 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
}

/**
 * The ingredients a step names, for the amounts shown under it in cook mode.
 * An ingredient is named when every word that says what it is appears in the
 * step ("garlic powder" needs both), or when its main word does and no other
 * ingredient shares it ("butter" in "melt the butter", but not "peanut
 * butter" while a plain "butter" is also on the card).
 */
export function ingredientsInStep<T extends { name: string }>(step: string, ingredients: readonly T[]): T[] {
  const words = new Set(coreWords(step));
  if (words.size === 0) return [];
  const heads = ingredients.map((ingredient) => headOf(ingredient.name)[0] ?? null);
  const cores = ingredients.map((ingredient) => coreWords(ingredient.name));
  const named = ingredients.map((_, index) => {
    const core = cores[index];
    if (core.length === 0) return false;
    if (core.every((word) => words.has(word))) return true;
    const head = heads[index];
    return head !== null && words.has(head) && heads.filter((other) => other === head).length === 1;
  });
  // "Add garlic powder" names the powder, not also the plain "garlic" it contains.
  return ingredients.filter(
    (_, index) =>
      named[index] &&
      !cores.some(
        (other, otherIndex) =>
          otherIndex !== index && named[otherIndex] && other.length > cores[index].length && cores[index].every((word) => other.includes(word)),
      ),
  );
}

/** "1:05:00", "12:30", "0:45". */
export function formatClock(seconds: number): string {
  const total = Math.max(0, Math.ceil(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours ? `${hours}:${pad(minutes)}:${pad(secs)}` : `${minutes}:${pad(secs)}`;
}
