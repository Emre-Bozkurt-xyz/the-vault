import { describe, expect, it } from "vitest";

import { decimalFromString, decimalToString, type Decimal } from "./decimal";
import {
  exponentialOf,
  logarithm,
  naturalLog,
  power,
  squareRoot,
  type MathOutcome,
} from "./elementary";

/**
 * Expected digits come from Python's `decimal` module at 120 significant
 * digits, rounded half-even to the stated places: an independent reference,
 * not this module's own output.
 */

function d(literal: string): Decimal {
  const value = decimalFromString(literal);

  if (!value) {
    throw new Error(`test literal "${literal}" did not parse`);
  }

  return value;
}

function str(outcome: MathOutcome): string {
  if (!outcome.ok) {
    throw new Error(`expected a value, got ${outcome.reason}`);
  }

  return decimalToString(outcome.value);
}

function reason(outcome: MathOutcome): string | null {
  return outcome.ok ? null : outcome.reason;
}

describe("power with a fractional exponent", () => {
  it("is exact when the result has an exact decimal form", () => {
    expect(str(power(d("4"), d("0.5")))).toBe("2");
    expect(str(power(d("6.25"), d("0.5")))).toBe("2.5");
    expect(str(power(d("32"), d("0.2")))).toBe("2");
  });

  it("is right to the 20th place for a large result", () => {
    expect(str(power(d("1000"), d("1.5")))).toBe("31622.77660168379331998894");
  });

  it("is right to the 20th place when it has none", () => {
    expect(str(power(d("2"), d("0.5")))).toBe("1.4142135623730950488");
    expect(str(power(d("1.07"), d("0.08333333333333333333")))).toBe(
      "1.00565414538740527706",
    );
    expect(str(power(d("1.5"), d("-2.5")))).toBe("0.3628873693012115701");
  });

  it("evaluates the compounding factor from the TODO's calc block", () => {
    // 2.14^(0.02 / 52), where 0.02 / 52 is first rounded to 20 places.
    expect(str(power(d("2.14"), d("0.00038461538461538462")))).toBe(
      "1.00029266044326533706",
    );
  });

  it("takes an odd root of a negative number", () => {
    // 0.2 = 1/5 and 0.6 = 3/5: odd denominators, so real results exist.
    expect(str(power(d("-32"), d("0.2")))).toBe("-2");
    expect(str(power(d("-32"), d("0.6")))).toBe("-8");
    expect(str(power(d("-32"), d("0.4")))).toBe("4");
  });

  it("has no real value for an even root of a negative number", () => {
    expect(reason(power(d("-8"), d("0.5")))).toBe("domain");
    expect(reason(power(d("-2"), d("0.25")))).toBe("domain");
  });

  it("handles a zero base", () => {
    expect(str(power(d("0"), d("0.5")))).toBe("0");
    expect(reason(power(d("0"), d("-0.5")))).toBe("divide-by-zero");
  });

  it("refuses a result past the magnitude guard", () => {
    expect(reason(power(d("10"), d("30.5")))).toBe("too-large");
  });

  it("rounds a vanishing result to zero", () => {
    expect(str(power(d("10"), d("-25.5")))).toBe("0");
  });
});

describe("power with a whole exponent", () => {
  it("stays exact", () => {
    expect(str(power(d("2"), d("10")))).toBe("1024");
    expect(str(power(d("1.1"), d("2")))).toBe("1.21");
    expect(str(power(d("-2"), d("3")))).toBe("-8");
    expect(str(power(d("-2"), d("4")))).toBe("16");
  });

  it("treats anything to the zero as one", () => {
    expect(str(power(d("1200.55"), d("0")))).toBe("1");
    expect(str(power(d("0"), d("0")))).toBe("1");
  });

  it("rounds once, to multiplication's 28 places", () => {
    expect(str(power(d("0.3"), d("30")))).toBe("0.0000000000000002058911320946");
  });

  it("takes a negative power as one exact division", () => {
    expect(str(power(d("2"), d("-1")))).toBe("0.5");
    // 0.5^50 needs 50 places; the old repeated rounding at 28 lost it.
    expect(str(power(d("0.5"), d("-50")))).toBe("1125899906842624");
  });

  it("goes through ln and exp when the exact digits would be huge", () => {
    expect(str(power(d("1.0001"), d("100000")))).toBe(
      "22015.4560485521986457014565816587",
    );
  });

  it("refuses an explosive power instead of allocating it", () => {
    expect(reason(power(d("9"), d("999999")))).toBe("too-large");
    expect(reason(power(d("9"), d("387420489")))).toBe("too-large");
  });

  it("reports zero to a negative power as division by zero", () => {
    expect(reason(power(d("0"), d("-1")))).toBe("divide-by-zero");
  });
});

describe("squareRoot", () => {
  it("is exact for perfect squares", () => {
    expect(str(squareRoot(d("144")))).toBe("12");
    expect(str(squareRoot(d("0.0625")))).toBe("0.25");
    expect(str(squareRoot(d("0")))).toBe("0");
  });

  it("is right to the 20th place otherwise", () => {
    expect(str(squareRoot(d("2")))).toBe("1.4142135623730950488");
  });

  it("agrees with a half power", () => {
    expect(str(squareRoot(d("2")))).toBe(str(power(d("2"), d("0.5"))));
  });

  it("has no real value below zero", () => {
    expect(reason(squareRoot(d("-4")))).toBe("domain");
  });
});

describe("naturalLog", () => {
  it("matches the reference digits", () => {
    expect(str(naturalLog(d("2")))).toBe("0.69314718055994530942");
    expect(str(naturalLog(d("10")))).toBe("2.30258509299404568402");
    expect(str(naturalLog(d(`0.${"0".repeat(99)}1`)))).toBe(
      "-230.2585092994045684018",
    );
  });

  it("is exactly zero at one", () => {
    expect(str(naturalLog(d("1")))).toBe("0");
  });

  it("has no real value at or below zero", () => {
    expect(reason(naturalLog(d("0")))).toBe("domain");
    expect(reason(naturalLog(d("-1")))).toBe("domain");
  });
});

describe("exponentialOf", () => {
  it("matches the reference digits", () => {
    expect(str(exponentialOf(d("1")))).toBe("2.71828182845904523536");
    expect(str(exponentialOf(d("-10")))).toBe("0.00004539992976248485");
    expect(str(exponentialOf(d("50")))).toBe(
      "5184705528587072464087.45332293348538482747",
    );
  });

  it("is exactly one at zero", () => {
    expect(str(exponentialOf(d("0")))).toBe("1");
  });

  it("refuses a result past the magnitude guard", () => {
    expect(reason(exponentialOf(d("70")))).toBe("too-large");
    expect(reason(exponentialOf(d("1000000")))).toBe("too-large");
  });

  it("rounds a vanishing result to zero", () => {
    expect(str(exponentialOf(d("-1000000")))).toBe("0");
  });
});

describe("logarithm", () => {
  it("defaults to base 10 and is exact on powers of the base", () => {
    expect(str(logarithm(d("1000")))).toBe("3");
    expect(str(logarithm(d("0.001")))).toBe("-3");
    expect(str(logarithm(d("8"), d("2")))).toBe("3");
  });

  it("is right to the 20th place otherwise", () => {
    expect(str(logarithm(d("10"), d("2")))).toBe("3.32192809488736234787");
  });

  it("has no real value for a bad value or base", () => {
    expect(reason(logarithm(d("0")))).toBe("domain");
    expect(reason(logarithm(d("10"), d("1")))).toBe("domain");
    expect(reason(logarithm(d("10"), d("-2")))).toBe("domain");
  });
});
