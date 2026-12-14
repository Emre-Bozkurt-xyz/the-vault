import { describe, expect, it } from "vitest";

import { mermaidConfig, mix } from "./config";
import { keepReadable, readableError } from "./text";

describe("keepReadable", () => {
  it("lets a wide diagram shrink only to half", () => {
    expect(keepReadable('<svg id="d" style="max-width: 1000px;" viewBox="0 0 1000 10"><g style="max-width: 5px"/></svg>')).toBe(
      '<svg id="d" style="max-width: 1000px; min-width: min(500px, 1000px);" viewBox="0 0 1000 10"><g style="max-width: 5px"/></svg>',
    );
  });

  it("leaves an svg without a natural width alone", () => {
    expect(keepReadable('<svg viewBox="0 0 1 1"></svg>')).toBe('<svg viewBox="0 0 1 1"></svg>');
  });
});

describe("readableError", () => {
  it("keeps where it went wrong and drops the pointer line", () => {
    expect(readableError(new Error("Parse error on line 2:\n...chart LR  A -->\n------------------^\nExpecting 'AMP', got 'EOF'"))).toBe(
      "Parse error on line 2: ...chart LR  A -->",
    );
    expect(readableError(new Error(""))).toMatch(/could not read/);
  });
});

describe("mermaidConfig", () => {
  it("mixes colours", () => {
    expect(mix("#ff0000", "#000000", 0.5)).toBe("#800000");
    expect(mix("#123456", "#ffffff", 0)).toBe("#ffffff");
  });

  it("keeps Mermaid strict and gives every scale step a colour", () => {
    const colors = new Proxy({}, { get: () => "#101010" }) as Parameters<typeof mermaidConfig>[0]["colors"];
    const config = mermaidConfig({ scheme: "dark", colors, chart: ["#ff0000", "#00ff00"], fontFamily: "x", fontSize: 16, css: "" });
    expect(config.securityLevel).toBe("strict");
    expect(config.themeVariables).toMatchObject({ pie1: "#ff0000", git1: "#00ff00", cScaleLabel11: "#101010" });
    expect(Object.values(config.themeVariables).every((value) => value !== undefined)).toBe(true);
  });
});
