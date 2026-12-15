import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { extensionFenceWarnings } from "@/lib/extension-host/server";

import { newDrawnFences, visualWarnings } from "./check";

const fence = (info: string, body: string) => `\`\`\`${info}\n${body}\n\`\`\``;
const messages = (markdown: string, before?: string) => visualWarnings(markdown, before).map((warning) => warning.message);

describe("visualWarnings", () => {
  it("has nothing to say about a sound visual, or about code samples", () => {
    expect(messages(fence("svg", '<svg viewBox="0 0 9 9"><use href="#a"/><image href="data:image/png;base64,AA"/></svg>'))).toEqual([]);
    expect(messages(fence("html render", '<a href="https://example.com">x</a> <b style="color:red">on = off</b>'))).toEqual([]);
    expect(messages(fence("html", "<script>1</script>"))).toEqual([]);
    expect(messages(fence("html render", "<p id=a></p><script>a.textContent = 1</script>"))).toEqual([]);
  });

  it("says what will not run, load or scale, and where", () => {
    const markdown = `# T\n\n${fence("html render", '<script src="https://cdn.example.com/chart.js"></script>')}\n\n${fence("html render", '<img src="https://example.com/a.png">')}\n\n${fence("svg", "<svg><g/></svg>")}`;
    const warnings = visualWarnings(markdown);
    expect(warnings.map((warning) => warning.line)).toEqual([3, 7, 11]);
    expect(warnings[0].message).toMatch(/Nothing is loaded.*scripts/);
    expect(warnings[1].message).toMatch(/Nothing is loaded/);
    expect(warnings[2].message).toMatch(/viewBox/);
    expect(messages(fence("svg", '<svg viewBox="0 0 1 1" onload="go()"></svg>'))[0]).toMatch(/event handlers/);
    expect(messages(fence("svg", "<p>no</p>"))).toHaveLength(1);
  });

  it("names variables that don't exist, unless the block defines or guards them", () => {
    const svg = (body: string) => fence("svg", `<svg viewBox="0 0 1 1">${body}</svg>`);
    expect(messages(svg('<rect fill="var(--chart-9)" stroke="var( --chart-1 )"/><g fill="var(--chart-9)"/>'))).toEqual([
      expect.stringMatching(/^--chart-9 is not a variable here/),
    ]);
    expect(messages(svg("<style>:root{--own: red}.a{fill:var(--own)}</style>"))).toEqual([]);
    expect(messages(svg('<rect fill="var(--nope, red)"/>'))).toEqual([]);
    expect(messages(fence("html render", '<p style="color:var(--x)"></p><script>document.body.style.setProperty("--x", "red")</script>'))).toEqual([]);
  });

  it("only speaks of what the edit added", () => {
    const old = fence("svg", "<svg><g/></svg>");
    expect(messages(`New line\n\n${old}`, old)).toEqual([]);
    expect(messages(`${old}\n\n${fence("svg", "<svg></svg>")}`, old)).toHaveLength(1);
  });
});

describe("extension fences", () => {
  it("finds new mermaid fences, in lists too, and leaves them to the extension", async () => {
    const old = fence("mermaid", "flowchart LR\n  A --> B");
    const markdown = `${old}\n\n- item\n\n  ${fence("mermaid", "flowchart LR\n  A -->").replace(/\n/g, "\n  ")}`;
    const added = newDrawnFences(markdown, old);
    expect(added).toEqual([{ line: 8, fence: { owner: "vault.mermaid", name: "mermaid" }, source: "flowchart LR\n  A -->" }]);
    expect(visualWarnings(markdown, old)).toEqual([]);
    const warnings = await extensionFenceWarnings(added);
    expect(warnings).toEqual([{ line: 8, message: expect.stringMatching(/^This Mermaid diagram does not parse/) }]);
  }, 30_000);
});

describe("the visuals guide", () => {
  const guide = readFileSync(fileURLToPath(new URL("../../content/docs/customization/visuals.md", import.meta.url)), "utf8");

  it("draws its own examples without a warning", () => {
    expect(guide).toMatch(/^```svg$/m);
    expect(guide).toMatch(/^```html render$/m);
    expect(visualWarnings(guide)).toEqual([]);
  });
});
