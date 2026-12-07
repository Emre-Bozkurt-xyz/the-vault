import { describe, expect, it } from "vitest";

import { fuzzyMatch } from "./fuzzy-match";

function score(query: string, text: string): number {
  const match = fuzzyMatch(query, text);
  if (!match) throw new Error(`"${query}" should match "${text}"`);
  return match.score;
}

describe("fuzzyMatch", () => {
  it("matches an empty query with score 0 and nothing highlighted", () => {
    expect(fuzzyMatch("", "Anything")).toEqual({ score: 0, indices: [] });
    expect(fuzzyMatch("   ", "Anything")).toEqual({ score: 0, indices: [] });
  });

  it("matches a case-insensitive subsequence and reports its positions", () => {
    expect(fuzzyMatch("MRN", "marinades")?.indices).toEqual([0, 2, 4]);
    expect(fuzzyMatch("food/mar", "Food/Marinades")?.indices).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it("returns null when the characters are missing or out of order", () => {
    expect(fuzzyMatch("xyz", "Marinades")).toBeNull();
    expect(fuzzyMatch("sm", "Marinades")).toBeNull();
    expect(fuzzyMatch("marinadess", "Marinades")).toBeNull();
  });

  it("prefers the alignment on word starts and consecutive runs for highlighting", () => {
    // Greedy left-to-right would take the "m" and "a" of "Grammar"; the best
    // alignment is the word "Marinades".
    expect(fuzzyMatch("mar", "Grammar Marinades")?.indices).toEqual([8, 9, 10]);
    // Word starts after "/", "-", "_" and ".".
    expect(fuzzyMatch("fb", "foo-bar")?.indices).toEqual([0, 4]);
    expect(fuzzyMatch("fb", "foo_bar")?.indices).toEqual([0, 4]);
    expect(fuzzyMatch("fb", "foo.bar")?.indices).toEqual([0, 4]);
    expect(fuzzyMatch("fb", "foo/bar")?.indices).toEqual([0, 4]);
  });

  it("ranks exact above prefix above word start above mid-word", () => {
    const exact = score("notes", "Notes");
    const prefix = score("notes", "Notes archive");
    const wordStart = score("notes", "Old notes");
    const midWord = score("notes", "Keynotes");
    expect(exact).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(wordStart);
    expect(wordStart).toBeGreaterThan(midWord);
  });

  it("ranks consecutive characters above scattered ones", () => {
    expect(score("mar", "Marinades")).toBeGreaterThan(score("mar", "Meal planner"));
  });

  it("penalises gaps, longer ones more, up to a cap", () => {
    const short = score("ab", "a-xb");
    const long = score("ab", "a-xxxxb");
    expect(short).toBeGreaterThan(long);
    // Past the cap, a longer gap costs nothing more.
    expect(score("ab", `a${"x".repeat(30)}b`)).toBe(score("ab", `a${"x".repeat(40)}b`));
  });

  it("needs every whitespace-separated term, in any order, and merges their positions", () => {
    const match = fuzzyMatch("mar food", "Food/Marinades");
    expect(match?.indices).toEqual([0, 1, 2, 3, 5, 6, 7]);
    expect(fuzzyMatch("mar soup", "Food/Marinades")).toBeNull();
  });

  it("keeps positions aligned with the original text", () => {
    // "İ" lowercases to two code units; positions after it must not shift.
    expect(fuzzyMatch("st", "İstanbul")?.indices).toEqual([1, 2]);
  });
});
