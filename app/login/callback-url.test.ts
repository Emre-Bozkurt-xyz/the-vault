import { describe, expect, it } from "vitest";

import { sanitizeCallbackUrl } from "@/app/login/callback-url";

describe("sanitizeCallbackUrl", () => {
  it("keeps same-origin paths, query included", () => {
    expect(sanitizeCallbackUrl("/workspace")).toBe("/workspace");
    const connect = "/desktop/connect?challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&state=abcdefghijklmnop&scheme=vault";
    expect(sanitizeCallbackUrl(connect)).toBe(connect);
  });

  it.each([
    ["missing", undefined],
    ["absolute URL", "https://evil.example/"],
    ["protocol-relative", "//evil.example/"],
    ["backslash host", "/\\evil.example"],
    ["tab trick", "/\t/evil.example"],
    ["newline trick", "/\n/evil.example"],
    ["javascript", "javascript:alert(1)"],
    ["not a string", ["/workspace"]],
  ])("falls back for %s", (_label, value) => {
    expect(sanitizeCallbackUrl(value)).toBe("/dashboard");
  });
});
