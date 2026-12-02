/** Display helpers for Settings → Connected apps. Pure, so they are unit-tested. */

const units: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
];

/** "just now", "5 minutes ago", "3 hours ago", "2 days ago". */
export function formatAgo(then: number, now: number = Date.now()): string {
  const elapsed = Math.max(0, now - then);

  if (elapsed < 60_000) {
    return "just now";
  }

  const format = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

  for (const [unit, size] of units) {
    if (elapsed >= size) {
      return format.format(-Math.floor(elapsed / size), unit);
    }
  }

  return "just now";
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
}

function plural(count: number, noun: string): string {
  return `${count.toLocaleString("en")} ${noun}${count === 1 ? "" : "s"}`;
}

/** "42 calls · 7 writes · 1 error · 2 rate-limited", leaving out zero extras. */
export function summarizeUsageCounts(usage: {
  calls: number;
  writes: number;
  errors: number;
  rateLimited: number;
}): string {
  const parts = [plural(usage.calls, "call")];
  if (usage.writes > 0) parts.push(plural(usage.writes, "write"));
  if (usage.errors > 0) parts.push(plural(usage.errors, "error"));
  if (usage.rateLimited > 0) parts.push(`${usage.rateLimited.toLocaleString("en")} rate-limited`);
  return parts.join(" · ");
}
