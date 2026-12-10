/**
 * Powers, roots, logarithms and exponentials for `:calc`, on the same exact
 * `bigint` decimals as `decimal.ts`. No floating point anywhere.
 *
 * ## The contract: exact, or rounded once
 *
 * Every result is either the exact value or the exact value rounded once,
 * half-even, to a fixed number of places: the promise division already makes.
 * `4^0.5` is `2`, `1.1^2` is `1.21`, and `2.14^(0.02 / 52)` — irrational, so no
 * finite representation can hold it — is right to its last kept digit.
 *
 * - **Whole powers** are computed exactly while the exact digits stay small,
 *   then rounded once to {@link MAX_SCALE}, multiplication's precision, since a
 *   whole power is repeated multiplication. A negative whole power is one
 *   division by that exact power, rounded like any other division.
 * - **Everything else** (fractional powers, `sqrt`, `ln`, `exp`, `log`) has no
 *   exact decimal form in general and is rounded to {@link DIVISION_SCALE}
 *   places, like a quotient. `sqrt` is exact integer arithmetic (`isqrt`).
 *
 * ## How the last digit is made right
 *
 * `ln` and `exp` run in `bigint` fixed point at a working precision far past the
 * target: `ln` by range reduction to [1, 2) and the `atanh` series, `exp` by
 * reduction modulo `ln 2` and the Taylor series. The working precision carries
 * {@link GUARD_DIGITS} beyond the target plus headroom for everything that
 * magnifies error (the result's size, the exponent's size, a log base near 1),
 * so the approximation is within 10^-(target + GUARD_DIGITS) of the truth.
 *
 * The result is accepted only when both ends of that error interval round to
 * the same digits. Otherwise the true value sits on a rounding boundary and the
 * computation reruns with {@link RETRY_DIGITS} more precision (Ziv's strategy).
 * After {@link MAX_ATTEMPTS} the best approximation's own rounding is returned,
 * which only happens within 10^-(target + 70) of an exact half-way point.
 */

import {
  DIVISION_SCALE,
  MAX_INTEGER_DIGITS,
  MAX_SCALE,
  ONE,
  ZERO,
  absolute,
  divide,
  equals,
  exceedsMagnitudeLimit,
  integerDigits,
  isInteger,
  isNegative,
  isZero,
  makeDecimal,
  negate,
  roundTo,
  type Decimal,
} from "./decimal";

/** Why a result does not exist. The evaluator words each for its operation. */
export type MathFailure =
  /** No real-number result: `sqrt(-4)`, `ln(0)`, `(-8)^0.5`. */
  | "domain"
  /** Past the magnitude guard (`MAX_INTEGER_DIGITS`). */
  | "too-large"
  /** Zero to a negative power. */
  | "divide-by-zero";

export type MathOutcome =
  | { ok: true; value: Decimal }
  | { ok: false; reason: MathFailure };

/** Digits computed past the target before a rounding is trusted. */
const GUARD_DIGITS = 10;

/**
 * Headroom over the truncation error the series accumulate. Each fixed-point
 * step loses under one unit in the last place; a full `ln` plus `exp` takes a
 * few hundred thousand units at worst (a literal hundreds of decades from 1),
 * under six digits.
 */
const SLACK_DIGITS = 10;

/** Extra precision per retry when a value lands on a rounding boundary. */
const RETRY_DIGITS = 20;
const MAX_ATTEMPTS = 4;

/**
 * Whole powers are computed exactly while the exact mantissa stays under this
 * many digits; past it (`1.0001^100000`) they go through `exp`/`ln`, still
 * rounded once. Exact bigints this size cost microseconds.
 */
const EXACT_POWER_DIGITS = 400;

const TEN: Decimal = { mantissa: 10n, scale: 0 };

function success(value: Decimal): MathOutcome {
  return { ok: true, value };
}

function failure(reason: MathFailure): MathOutcome {
  return { ok: false, reason };
}

function pow10(exponent: number): bigint {
  return 10n ** BigInt(exponent);
}

function absBigInt(value: bigint): bigint {
  return value < 0n ? -value : value;
}

function digitCount(value: bigint): number {
  return absBigInt(value).toString().length;
}

function gcd(a: bigint, b: bigint): bigint {
  let x = absBigInt(a);
  let y = absBigInt(b);

  while (y !== 0n) {
    [x, y] = [y, x % y];
  }

  return x;
}

function isPositive(value: Decimal): boolean {
  return !isZero(value) && !isNegative(value);
}

// ---------------------------------------------------------------------------
// Fixed point: a bigint `v` at scale `s` stands for v / 10^s.
// ---------------------------------------------------------------------------

/** `value × 10^scale`, truncated toward zero. */
function toFixed(value: Decimal, scale: number): bigint {
  return scale >= value.scale
    ? value.mantissa * pow10(scale - value.scale)
    : value.mantissa / pow10(value.scale - scale);
}

/** `atanh(z) = z + z³/3 + z⁵/5 + …`; for |z| ≤ 1/3 each term is a ninth of the last. */
function atanhFixed(z: bigint, one: bigint): bigint {
  const zSquared = (z * z) / one;
  let power = z;
  let sum = 0n;

  for (let k = 1n; power !== 0n; k += 2n) {
    sum += power / k;
    power = (power * zSquared) / one;
  }

  return sum;
}

type Constants = { ln2: bigint; ln10: bigint };

const constantsByScale = new Map<number, Constants>();

function constants(scale: number): Constants {
  const cached = constantsByScale.get(scale);

  if (cached) {
    return cached;
  }

  const one = pow10(scale);
  // ln 2 = 2·atanh(1/3); ln 10 = ln 8 + ln 1.25, and ln 1.25 = 2·atanh(1/9).
  const ln2 = 2n * atanhFixed(one / 3n, one);
  const ln10 = 3n * ln2 + 2n * atanhFixed(one / 9n, one);
  const computed = { ln2, ln10 };

  // Scales vary with the operands' sizes and retries; keep the cache bounded.
  if (constantsByScale.size >= 32) {
    constantsByScale.clear();
  }

  constantsByScale.set(scale, computed);
  return computed;
}

/** `ln(x) × 10^scale` for x > 0. */
function lnFixed(x: Decimal, scale: number): bigint {
  const one = pow10(scale);
  const { ln2, ln10 } = constants(scale);

  // x = a × 10^decade with 1 ≤ a < 10, then a = m × 2^halvings with 1 ≤ m < 2.
  const digits = digitCount(x.mantissa);
  const decade = digits - 1 - x.scale;
  let m = (x.mantissa * one) / pow10(digits - 1);
  let halvings = 0n;

  while (m >= 2n * one) {
    m /= 2n;
    halvings += 1n;
  }

  // ln m = 2·atanh((m - 1) / (m + 1)), with 0 ≤ that ratio < 1/3.
  const z = ((m - one) * one) / (m + one);

  return 2n * atanhFixed(z, one) + halvings * ln2 + BigInt(decade) * ln10;
}

/** `e^(t / 10^scale) × 10^scale`. */
function expFixed(t: bigint, scale: number): bigint {
  const one = pow10(scale);
  const { ln2 } = constants(scale);

  // t = n·ln 2 + r with |r| < ln 2, so e^t = 2^n · e^r.
  const n = t / ln2;
  const r = t - n * ln2;

  let sum = one;
  let term = one;

  for (let k = 1n; term !== 0n; k += 1n) {
    term = (term * r) / (one * k);
    sum += term;
  }

  return n >= 0n ? sum << n : sum >> -n;
}

type Approximation = { fixed: bigint; scale: number };

/**
 * Rounds to `target` places once the approximation's error cannot change the
 * digits. `approximate(extra)` must be within 10^-(target + GUARD_DIGITS +
 * extra) of the true value.
 */
function correctlyRounded(
  target: number,
  approximate: (extra: number) => Approximation,
): Decimal {
  let nearest = ZERO;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const extra = attempt * RETRY_DIGITS;
    const { fixed, scale } = approximate(extra);
    const error = pow10(scale - target - GUARD_DIGITS - extra);
    const low = roundTo({ mantissa: fixed - error, scale }, target);
    const high = roundTo({ mantissa: fixed + error, scale }, target);

    if (equals(low, high)) {
      return low;
    }

    nearest = roundTo({ mantissa: fixed, scale }, target);
  }

  return nearest;
}

/**
 * `e^t` rounded to `target` places, for an exponent given at any scale by
 * `exponentAt`. `amplification` is how many digits the exponent's own error is
 * magnified by (an exponent built from `y · ln x` carries `y`'s size).
 */
function exponential(
  exponentAt: (scale: number) => bigint,
  amplification: number,
  target: number,
): MathOutcome {
  // The result may reach MAX_INTEGER_DIGITS + 1 digits before the guard turns
  // it away, and its absolute error scales with it.
  const baseScale =
    target + GUARD_DIGITS + SLACK_DIGITS + MAX_INTEGER_DIGITS + 1 + amplification;
  const t = exponentAt(baseScale);
  const { ln10 } = constants(baseScale);

  if (t > BigInt(MAX_INTEGER_DIGITS + 1) * ln10) {
    return failure("too-large");
  }

  // Below 10^-(target + 1) the value rounds to zero.
  if (t < -BigInt(target + 1) * ln10) {
    return success(ZERO);
  }

  const value = correctlyRounded(target, (extra) => {
    const scale = baseScale + extra;
    return { fixed: expFixed(exponentAt(scale), scale), scale };
  });

  return exceedsMagnitudeLimit(value) ? failure("too-large") : success(value);
}

/** `base^exponent` for base > 0, through `e^(exponent · ln base)`. */
function powerViaLog(
  base: Decimal,
  exponent: Decimal,
  target: number,
): MathOutcome {
  return exponential(
    (scale) => (lnFixed(base, scale) * toFixed(exponent, scale)) / pow10(scale),
    integerDigits(exponent),
    target,
  );
}

/** `base^n` for base > 0 and a whole n. */
function wholePower(base: Decimal, exponent: Decimal): MathOutcome {
  const n = exponent.mantissa;
  const count = absBigInt(n);

  if (BigInt(digitCount(base.mantissa)) * count > BigInt(EXACT_POWER_DIGITS)) {
    return powerViaLog(base, exponent, n >= 0n ? MAX_SCALE : DIVISION_SCALE);
  }

  const exact = makeDecimal(base.mantissa ** count, base.scale * Number(count));

  if (n >= 0n) {
    if (exceedsMagnitudeLimit(exact)) {
      return failure("too-large");
    }

    return success(exact.scale > MAX_SCALE ? roundTo(exact, MAX_SCALE) : exact);
  }

  // `exact` is positive, so the division cannot fail.
  const reciprocal = divide(ONE, exact) ?? ZERO;

  return exceedsMagnitudeLimit(reciprocal)
    ? failure("too-large")
    : success(reciprocal);
}

/**
 * The sign `(-1)^exponent` takes, or null when it is not a real number.
 *
 * A decimal exponent is p / 10^k. Reduced to lowest terms p / q, a negative base
 * has a real power exactly when q is odd (an odd root), and the result is
 * negative when p is odd: `(-32)^0.2` is the fifth root, `-2`; `(-8)^0.5` has no
 * real value. Note that `1/3` reaches calc as a 20-place decimal, whose reduced
 * denominator is even, so `(-8)^(1/3)` has no real value here.
 */
function signOfNegativePower(exponent: Decimal): -1 | 1 | null {
  const denominator = pow10(exponent.scale);
  const common = gcd(exponent.mantissa, denominator);

  if ((denominator / common) % 2n === 0n) {
    return null;
  }

  return (exponent.mantissa / common) % 2n === 0n ? 1 : -1;
}

// ---------------------------------------------------------------------------
// Public operations
// ---------------------------------------------------------------------------

/** `base ^ exponent` for any decimal exponent. */
export function power(base: Decimal, exponent: Decimal): MathOutcome {
  if (isZero(base)) {
    if (isZero(exponent)) {
      return success(ONE);
    }

    return isNegative(exponent) ? failure("divide-by-zero") : success(ZERO);
  }

  let sign: -1 | 1 = 1;

  if (isNegative(base)) {
    const negativeSign = signOfNegativePower(exponent);

    if (negativeSign === null) {
      return failure("domain");
    }

    sign = negativeSign;
  }

  const magnitude = absolute(base);
  const result = isInteger(exponent)
    ? wholePower(magnitude, exponent)
    : powerViaLog(magnitude, exponent, DIVISION_SCALE);

  return result.ok && sign === -1 ? success(negate(result.value)) : result;
}

/** Floor of the square root of a non-negative integer (Newton's method). */
function isqrt(n: bigint): bigint {
  if (n < 2n) {
    return n;
  }

  // Start above the root; each step then descends monotonically to it.
  let x = 1n << BigInt((n.toString(2).length + 1) >> 1);

  for (;;) {
    const next = (x + n / x) >> 1n;

    if (next >= x) {
      return x;
    }

    x = next;
  }
}

/** Square root, exact integer arithmetic rounded once to DIVISION_SCALE places. */
export function squareRoot(value: Decimal): MathOutcome {
  if (isNegative(value)) {
    return failure("domain");
  }

  // Two guard places, and enough to keep every digit of the radicand.
  const places = Math.max(DIVISION_SCALE + 2, Math.ceil(value.scale / 2));
  const radicand = value.mantissa * pow10(2 * places - value.scale);
  const root = isqrt(radicand);

  // Sticky digit, as in `divide`: an inexact root whose dropped digits read as
  // an exact half must still round up.
  const sticky = root * root !== radicand && root % 5n === 0n ? root + 1n : root;

  return success(roundTo({ mantissa: sticky, scale: places }, DIVISION_SCALE));
}

/** Natural logarithm, rounded to DIVISION_SCALE places. */
export function naturalLog(value: Decimal): MathOutcome {
  if (!isPositive(value)) {
    return failure("domain");
  }

  const baseScale = DIVISION_SCALE + GUARD_DIGITS + SLACK_DIGITS;

  return success(
    correctlyRounded(DIVISION_SCALE, (extra) => ({
      fixed: lnFixed(value, baseScale + extra),
      scale: baseScale + extra,
    })),
  );
}

/** `e^value`, rounded to DIVISION_SCALE places. */
export function exponentialOf(value: Decimal): MathOutcome {
  return exponential((scale) => toFixed(value, scale), 0, DIVISION_SCALE);
}

/** Logarithm in `base` (10 by default), rounded to DIVISION_SCALE places. */
export function logarithm(value: Decimal, base: Decimal = TEN): MathOutcome {
  if (!isPositive(value) || !isPositive(base) || equals(base, ONE)) {
    return failure("domain");
  }

  // A base near 1 has ln(base) near 0, magnifying every error by 1/|ln base|
  // and the result with it. |ln base| ≥ 10^-(base.scale + 1), so that many
  // digits, twice over, bound both.
  const magnification = base.scale + 1;
  const baseScale =
    DIVISION_SCALE + GUARD_DIGITS + SLACK_DIGITS + 2 * magnification + 5;

  const result = correctlyRounded(DIVISION_SCALE, (extra) => {
    const scale = baseScale + extra;
    const lnValue = lnFixed(value, scale);
    const lnBase = lnFixed(base, scale);

    return { fixed: (lnValue * pow10(scale)) / lnBase, scale };
  });

  return exceedsMagnitudeLimit(result) ? failure("too-large") : success(result);
}
