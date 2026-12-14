import { describe, expect, it } from "vitest";

import { SANDBOX_FRAME_FLAGS, sandboxFramePolicy, siteOrigins } from "./sandbox-frame";

const origin = "https://vault.example";

describe("sandboxFramePolicy", () => {
  it("never gives a document that runs script this site's origin", () => {
    expect(SANDBOX_FRAME_FLAGS).not.toContain("allow-same-origin");
    for (const kind of ["html", "tool"] as const) {
      const policy = sandboxFramePolicy(kind, [origin], []);
      expect(policy).toMatch(/^sandbox allow-scripts allow-forms;/);
      expect(policy).toContain("default-src 'none'");
      expect(policy).not.toMatch(/allow-same-origin|allow-top-navigation|allow-popups|connect-src|unsafe-eval/);
    }
  });

  it("lets only a tool load script, and only from /vendor/", () => {
    expect(sandboxFramePolicy("html", [origin], [])).toContain("script-src 'unsafe-inline';");
    expect(sandboxFramePolicy("tool", [origin], [])).toContain(`script-src 'unsafe-inline' ${origin}/vendor/;`);
  });

  it("can be framed by this site and by the embed hosts", () => {
    expect(sandboxFramePolicy("html", [origin], ["https://den.example"])).toContain(
      `frame-ancestors 'self' ${origin} https://den.example`,
    );
  });
});

describe("siteOrigins", () => {
  const headers = (values: Record<string, string>) => new Headers(values);

  it("adds the origin the browser used, when it differs", () => {
    expect(siteOrigins(origin, headers({ host: "vault.example", "x-forwarded-proto": "https" }))).toEqual([origin]);
    expect(siteOrigins("http://localhost:3000", headers({ host: "192.168.2.4:3000" }))).toEqual([
      "http://localhost:3000",
      "http://192.168.2.4:3000",
    ]);
  });

  it("ignores a host that isn't one", () => {
    expect(siteOrigins(origin, headers({ host: "x; script-src *" }))).toEqual([origin]);
    expect(siteOrigins(origin, headers({}))).toEqual([origin]);
  });
});
