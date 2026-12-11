/**
 * Kitchen's words (docs/33_KITCHEN_POLISH_PLAN.md §4.1): one word for each
 * thing that can happen to stock, and one way of writing dates. Every Kitchen
 * screen, toast and user-visible action message takes its wording from here.
 * Pure, so the model (`lib/`) and the server use it too.
 */
import { daysBetween } from "@/lib/extension-api/dates";

/** The word list. Never "Used", "Out", "Remove line", "est." or "(estimate)". */
export const WORDS = {
  /** New stock. */
  add: "Add",
  /** None left; the item moves to Ran out. */
  usedUp: "Used up",
  /** Thrown away; also logged as waste. */
  tossed: "Tossed",
  /** The group of used-up items. */
  ranOut: "Ran out",
  /** Back in stock, dated today. */
  restock: "Restock",
  /** Restock everything ticked in the shopping list. */
  putAway: "Put away",
  /** Remove the item for good. */
  delete: "Delete",
  /** Marks an estimate: "about 2 days left". */
  about: "about",
} as const;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "3 items", "1 item". */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** The first letter in upper case, for a date word that starts a sentence. */
export function capitalize(text: string): string {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/** "21 Nov", or "21 Nov 2025" when the year is not `today`'s. Never a weekday. */
export function dateWords(day: string, today: string): string {
  const [year, month, date] = day.split("-").map(Number);
  const base = `${date} ${MONTHS[month - 1] ?? ""}`.trim();
  return day.slice(0, 4) === today.slice(0, 4) ? base : `${base} ${year}`;
}

/**
 * A day as Kitchen says it, in lower case: "today", "yesterday", "3 days
 * ago" (up to 6), "tomorrow", "in 3 days" (up to 6), then "21 Nov" (with the
 * year only when it is not this one). Never a weekday.
 */
export function dayWords(day: string, today: string): string {
  const offset = daysBetween(today, day);
  if (offset === 0) return "today";
  if (offset === -1) return "yesterday";
  if (offset === 1) return "tomorrow";
  if (offset < 0 && offset >= -6) return `${-offset} days ago`;
  if (offset > 0 && offset <= 6) return `in ${offset} days`;
  return dateWords(day, today);
}

/**
 * Time left, as words: "2 days left", "about 2 days left" for an estimate;
 * weeks and months are rounded, so always "about": "about 3 weeks left".
 */
export function timeLeftWords(days: number, estimated: boolean): string {
  if (days < 14) return `${estimated ? `${WORDS.about} ` : ""}${plural(days, "day")} left`;
  if (days < 60) return `${WORDS.about} ${plural(Math.round(days / 7), "week")} left`;
  return `${WORDS.about} ${plural(Math.round(days / 30), "month")} left`;
}
