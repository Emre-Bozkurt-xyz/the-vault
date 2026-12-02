import { describe, expect, it } from "vitest";

import {
  MAX_DISPLAY_NAME_LENGTH,
  checkRedirectUri,
  describeRedirectUri,
  displayClientName,
} from "@/lib/mcp/oauth-clients";

describe("checkRedirectUri", () => {
  it.each([
    "https://claude.ai/api/mcp/auth_callback",
    "https://den.example.com/oauth/callback?x=1",
    "http://localhost:33418/callback",
    "http://127.0.0.1:5173/cb",
    "http://[::1]:8080/cb",
    "cursor://anysphere.cursor-retrieval/oauth/callback",
    "com.example.app:/oauth2redirect",
  ])("accepts %s", (uri) => {
    expect(checkRedirectUri(uri).ok).toBe(true);
  });

  it.each([
    ["javascript:alert(1)", "javascript"],
    ["data:text/html,hi", "data"],
    ["file:///etc/passwd", "file"],
    ["vbscript:msgbox", "vbscript"],
    ["http://evil.example.com/cb", "loopback"],
    ["http://localhost.evil.com/cb", "loopback"],
    ["https://vault.example.com@evil.com/cb", "credentials"],
    ["https://claude.ai/cb#frag", "fragment"],
    ["not a url", "valid URL"],
    ["", "empty"],
  ])("rejects %s", (uri, reason) => {
    const result = checkRedirectUri(uri);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain(reason);
  });

  it("rejects an overlong URI", () => {
    const result = checkRedirectUri(`https://a.example/${"x".repeat(2100)}`);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("too long");
  });
});

describe("describeRedirectUri", () => {
  it("names the host, a local program or an app scheme", () => {
    expect(describeRedirectUri("https://claude.ai/api/mcp/auth_callback")).toEqual({
      label: "claude.ai",
      kind: "web",
    });
    expect(describeRedirectUri("http://localhost:33418/callback")).toEqual({
      label: "localhost:33418",
      kind: "loopback",
    });
    expect(describeRedirectUri("cursor://anysphere.cursor-retrieval/cb")).toEqual({
      label: "cursor://",
      kind: "app",
    });
    expect(describeRedirectUri("javascript:alert(1)")).toBeNull();
  });
});

describe("displayClientName", () => {
  it("cleans and caps self-reported names", () => {
    expect(displayClientName("  Claude  ")).toBe("Claude");
    expect(displayClientName("Clau‮de​")).toBe("Claude");
    expect(displayClientName("Line\nbreak\ttab")).toBe("Line break tab");
    expect(displayClientName("​‮")).toBeNull();
    expect(displayClientName(null)).toBeNull();
    expect(displayClientName("")).toBeNull();

    const long = displayClientName("a".repeat(300));
    expect(long).toHaveLength(MAX_DISPLAY_NAME_LENGTH);
    expect(long?.endsWith("…")).toBe(true);
  });
});
