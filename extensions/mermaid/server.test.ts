import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

import mermaidPackage from "mermaid/package.json";
import { beforeAll, describe, expect, it } from "vitest";

import { describeParseError, mermaidParseError } from "./check";
import server from "./server";

/**
 * The check agents get when they write a diagram (plan 36 step 6b): Mermaid's
 * parser, run in a worker on the browser build in `public/vendor`.
 */

beforeAll(() => {
  const entry = path.join(process.cwd(), "public", "vendor", "mermaid", mermaidPackage.version, "mermaid.esm.min.mjs");
  if (!existsSync(entry)) execFileSync(process.execPath, ["scripts/copy-extension-vendor.mjs"]);
}, 60_000);

const check = (source: string) => server.checkFence!({ name: "mermaid", source });

describe("mermaid checkFence", () => {
  it("passes diagrams of every kind that parse, sanitized labels included", async () => {
    const diagrams = [
      "flowchart LR\n  A[\"<b>Start</b>\"] --> B",
      "sequenceDiagram\n  A->>B: hi",
      "pie title Pets\n  \"Dogs\": 3",
      "mindmap\n  root\n    a",
      "gantt\n  title Plan\n  section One\n  Task :a1, 2026-01-01, 3d",
      "classDiagram\n  A <|-- B",
      "stateDiagram-v2\n  [*] --> A",
      "erDiagram\n  A ||--o{ B : has",
      "timeline\n  title T\n  2020 : a",
      "gitGraph\n  commit\n  branch x",
      "xychart-beta\n  x-axis [a, b]\n  bar [1, 2]",
      "---\ntitle: X\n---\nflowchart LR\n  A --> B",
    ];
    expect(await Promise.all(diagrams.map(check))).toEqual(diagrams.map(() => null));
  }, 30_000);

  it("explains a diagram that does not parse", async () => {
    const message = await check("flowchart LR\n  A --> ");
    expect(message).toMatch(/^This Mermaid diagram does not parse.*Parse error on line \d+:.*Expecting/);
    expect(await check("sequenceDiagram\n  A->>B hi")).toMatch(/Parse error/);
    expect(await check("pie title X\n  a: 1")).toMatch(/Parsing failed/);
    expect(await check("not a diagram\n  x")).toMatch(/No diagram type detected/);
  }, 30_000);

  it("leaves empty and oversized sources alone", async () => {
    expect(await mermaidParseError("  ")).toBeNull();
    expect(await mermaidParseError(`flowchart LR\n${"  A --> B\n".repeat(6000)}`)).toBeNull();
  });

  it("keeps an error's first line and what was expected", () => {
    const error = "Parse error on line 3:\n...owchart LR  A -->\n---------------------^\nExpecting 'AMP', 'COLON', got 'EOF'";
    expect(describeParseError(error)).toBe(
      "This Mermaid diagram does not parse, so readers see its source and an error instead of a drawing. Parse error on line 3: Expecting 'AMP', 'COLON', got 'EOF'",
    );
  });
});
