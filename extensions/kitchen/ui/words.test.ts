import { describe, expect, it } from "vitest";

import { capitalize, dateWords, dayWords, plural, timeLeftWords, WORDS } from "./words";

const today = "2026-12-11";

describe("Kitchen's words", () => {
  it("has one word for each thing that happens to stock", () => {
    expect(WORDS.usedUp).toBe("Used up");
    expect(WORDS.ranOut).toBe("Ran out");
    expect(WORDS.delete).toBe("Delete");
    expect(WORDS.about).toBe("about");
  });

  it("says recent days in words, up to six days either side", () => {
    expect(dayWords("2026-12-11", today)).toBe("today");
    expect(dayWords("2026-12-10", today)).toBe("yesterday");
    expect(dayWords("2026-12-12", today)).toBe("tomorrow");
    expect(dayWords("2026-12-08", today)).toBe("3 days ago");
    expect(dayWords("2026-12-05", today)).toBe("6 days ago");
    expect(dayWords("2026-12-15", today)).toBe("in 4 days");
  });

  it("then gives the date, never a weekday, with a year only when it is not this one", () => {
    expect(dayWords("2026-12-04", today)).toBe("4 Dec");
    expect(dayWords("2026-11-21", today)).toBe("21 Nov");
    expect(dayWords("2026-12-25", today)).toBe("25 Dec");
    expect(dayWords("2027-01-04", today)).toBe("4 Jan 2027");
    expect(dayWords("2025-11-21", today)).toBe("21 Nov 2025");
    expect(dateWords("2026-12-11", today)).toBe("11 Dec");
    for (const day of ["2026-12-01", "2026-12-20", "2027-03-02"]) {
      expect(dayWords(day, today)).not.toMatch(/Mon|Tue|Wed|Thu|Fri|Sat|Sun/);
    }
  });

  it("phrases time left with 'about' for an estimate, never 'est.'", () => {
    expect(timeLeftWords(2, true)).toBe("about 2 days left");
    expect(timeLeftWords(1, false)).toBe("1 day left");
    expect(timeLeftWords(9, false)).toBe("9 days left");
    expect(timeLeftWords(21, false)).toBe("about 3 weeks left");
    expect(timeLeftWords(90, true)).toBe("about 3 months left");
    expect(timeLeftWords(2, true)).not.toMatch(/est/);
  });

  it("counts and capitalizes", () => {
    expect(plural(1, "item")).toBe("1 item");
    expect(plural(3, "item")).toBe("3 items");
    expect(plural(2, "batch", "batches")).toBe("2 batches");
    expect(capitalize("yesterday")).toBe("Yesterday");
    expect(capitalize("")).toBe("");
  });
});
