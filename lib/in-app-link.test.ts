import { describe, expect, it } from "vitest";

import { inAppHref } from "./in-app-link";

const here = "https://vault.example/docs/abc";

describe("inAppHref", () => {
  it("keeps root-relative links to another page", () => {
    expect(inAppHref("/docs/def", here)).toBe("/docs/def");
    expect(inAppHref("/docs/def?share=1#Heading", here)).toBe("/docs/def?share=1#Heading");
  });

  it("leaves other origins, schemes and protocol-relative links to the browser", () => {
    expect(inAppHref("https://example.com/x", here)).toBeNull();
    expect(inAppHref("//example.com/x", here)).toBeNull();
    expect(inAppHref("mailto:a@b.c", here)).toBeNull();
    expect(inAppHref("relative/path", here)).toBeNull();
  });

  it("leaves a jump within the current page to the browser", () => {
    expect(inAppHref("#section", here)).toBeNull();
    expect(inAppHref("/docs/abc#section", here)).toBeNull();
  });

  it("navigates to the current page's path when the query differs", () => {
    expect(inAppHref("/docs/abc?share=2", here)).toBe("/docs/abc?share=2");
  });
});
