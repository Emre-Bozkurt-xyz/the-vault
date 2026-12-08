/**
 * Day keys (`YYYY-MM-DD`) and the small natural date grammar Tasks uses, for
 * extensions (`docs/23_EXTENSION_SDK_PLAN.md` §8). Pure and client-safe.
 * Everything is relative to a supplied `today`, never the host clock, except
 * `todayDayKey`, which reads it.
 */
export {
  addDaysToDayKey,
  daysBetween,
  formatDueLabel,
  isValidDayKey,
  todayDayKey,
} from "@/lib/tasks/dates";
export { parseNaturalDate, type NaturalDate } from "@/lib/tasks/natural-date";
