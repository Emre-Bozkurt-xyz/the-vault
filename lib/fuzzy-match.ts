// Fuzzy (subsequence) matching for pickers: "fmar" finds "Food/Marinades".
// Kept free of React so it is unit-testable, like
// `components/workspace/command-ranking.ts`. The scoring follows the usual
// fuzzy-finder philosophy: characters that land on the start of the text or of
// a word, and runs of consecutive characters, beat scattered hits; gaps cost.

export type FuzzyMatch = {
  /** Higher is better. Only meaningful relative to other matches of the same query. */
  score: number;
  /** Positions in `text` (UTF-16 code units) of the matched characters, ascending. */
  indices: number[];
};

/** Every matched character. */
const SCORE_MATCH = 10;
/** The character is the first of the text. */
const BONUS_START = 15;
/** The character starts a word: it follows a space, `/`, `-`, `_` or `.`. */
const BONUS_WORD_START = 10;
/** The character directly follows the previous matched one. */
const BONUS_CONSECUTIVE = 8;
/** A gap between two matched characters costs this, plus one per extra skipped character... */
const PENALTY_GAP_OPEN = 3;
/** ...up to this much, so one long gap does not sink an otherwise good match. */
const PENALTY_GAP_MAX = 12;
/** The whole query (lowercased) equals the text. */
const BONUS_EXACT = 60;
/** The text starts with the whole query. */
const BONUS_PREFIX = 30;

const WORD_SEPARATORS = new Set([" ", "/", "-", "_", "."]);

/**
 * Case-insensitive fuzzy match of `query` against `text`. Each
 * whitespace-separated term of the query must match as a subsequence of the
 * text; the terms' scores add up and their indices merge. Returns `null` when
 * any term does not match. An empty query matches everything with score 0.
 */
export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  const terms = lowerChars(query.trim())
    .join("")
    .split(/\s+/)
    .filter(Boolean);

  if (terms.length === 0) {
    return { score: 0, indices: [] };
  }

  const lower = lowerChars(text);
  const indices = new Set<number>();
  let score = 0;

  for (const term of terms) {
    const match = matchTerm(term, text, lower);
    if (!match) return null;
    score += match.score;
    match.indices.forEach((index) => indices.add(index));
  }

  // Whole-query bonus: typing "mar" should decisively favour "Marinades"
  // over a text that merely contains m, a and r.
  const whole = terms.join(" ");
  const lowerText = lower.join("");
  if (lowerText === whole) score += BONUS_EXACT;
  else if (lowerText.startsWith(whole)) score += BONUS_PREFIX;

  return { score, indices: [...indices].sort((a, b) => a - b) };
}

/**
 * Lowercases character by character, so the result keeps one entry per UTF-16
 * code unit of the input and indices stay aligned (`"İ".toLowerCase()` is two
 * code units long).
 */
function lowerChars(value: string): string[] {
  return Array.from({ length: value.length }, (_, index) => value.charAt(index).toLowerCase());
}

function gapPenalty(skipped: number): number {
  return skipped === 0 ? 0 : Math.min(PENALTY_GAP_OPEN + skipped - 1, PENALTY_GAP_MAX);
}

function positionBonus(text: string, index: number): number {
  if (index === 0) return BONUS_START;
  return WORD_SEPARATORS.has(text.charAt(index - 1)) ? BONUS_WORD_START : 0;
}

/**
 * The best-scoring alignment of one term, by dynamic programming over the
 * positions where each term character occurs (usually a handful, so this stays
 * cheap): `best[i][j]` is the best score of the term's first `i + 1`
 * characters with character `i` placed at its `j`-th candidate position.
 */
function matchTerm(term: string, text: string, lower: string[]): FuzzyMatch | null {
  const candidates: number[][] = [];
  // By code unit, like `lower`, so an emoji in a name still lines up.
  for (let t = 0; t < term.length; t += 1) {
    const char = term.charAt(t);
    candidates.push(lower.flatMap((c, index) => (c === char ? [index] : [])));
  }
  if (candidates.some((positions) => positions.length === 0)) return null;

  const best: number[][] = [];
  const from: number[][] = [];

  candidates.forEach((positions, i) => {
    best.push([]);
    from.push([]);
    positions.forEach((position) => {
      const own = SCORE_MATCH + positionBonus(text, position);
      if (i === 0) {
        best[i]!.push(own);
        from[i]!.push(-1);
        return;
      }
      let top = Number.NEGATIVE_INFINITY;
      let topFrom = -1;
      candidates[i - 1]!.forEach((previous, k) => {
        const prior = best[i - 1]![k]!;
        if (previous >= position || prior === Number.NEGATIVE_INFINITY) return;
        const skipped = position - previous - 1;
        const value = prior + (skipped === 0 ? BONUS_CONSECUTIVE : -gapPenalty(skipped));
        if (value > top) {
          top = value;
          topFrom = k;
        }
      });
      best[i]!.push(topFrom === -1 ? Number.NEGATIVE_INFINITY : top + own);
      from[i]!.push(topFrom);
    });
  });

  const last = best[best.length - 1]!;
  let end = -1;
  last.forEach((value, j) => {
    if (value > Number.NEGATIVE_INFINITY && (end === -1 || value > last[end]!)) end = j;
  });
  if (end === -1) return null;

  // Walk the choices back from the best final position.
  const indices: number[] = [];
  for (let i = candidates.length - 1, j = end; i >= 0; j = from[i]![j]!, i -= 1) {
    indices.unshift(candidates[i]![j]!);
  }

  return { score: last[end]!, indices };
}
