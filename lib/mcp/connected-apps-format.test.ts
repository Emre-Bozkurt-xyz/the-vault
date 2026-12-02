import { describe, expect, it } from "vitest";

import {
  formatAgo,
  formatDuration,
  summarizeUsageCounts,
} from "@/lib/mcp/connected-apps-format";

describe("connected apps formatting", () => {
  it("formats elapsed time coarsely", () => {
    const now = 10_000_000_000;
    expect(formatAgo(now - 5_000, now)).toBe("just now");
    expect(formatAgo(now + 5_000, now)).toBe("just now");
    expect(formatAgo(now - 60_000, now)).toBe("1 minute ago");
    expect(formatAgo(now - 5 * 60_000, now)).toBe("5 minutes ago");
    expect(formatAgo(now - 3 * 3_600_000, now)).toBe("3 hours ago");
    expect(formatAgo(now - 86_400_000, now)).toBe("yesterday");
    expect(formatAgo(now - 4 * 86_400_000, now)).toBe("4 days ago");
  });

  it("formats durations", () => {
    expect(formatDuration(12.4)).toBe("12 ms");
    expect(formatDuration(1500)).toBe("1.5 s");
    expect(formatDuration(12_400)).toBe("12 s");
  });

  it("summarizes counts and leaves out zero extras", () => {
    expect(summarizeUsageCounts({ calls: 1, writes: 0, errors: 0, rateLimited: 0 })).toBe(
      "1 call",
    );
    expect(
      summarizeUsageCounts({ calls: 1200, writes: 7, errors: 1, rateLimited: 2 }),
    ).toBe("1,200 calls · 7 writes · 1 error · 2 rate-limited");
  });
});
