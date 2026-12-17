import { describe, expect, it } from "vitest";
import * as Y from "yjs";

import { applyAnchoredEdits, applyAnchoredEditsToString } from "@/lib/mcp/document-edits";

const css = ".vault-md-h1 { color: red; }\n.vault-md-p { margin: 0; }\n";

describe("applyAnchoredEditsToString", () => {
  it("applies several anchored edits in one pass", () => {
    expect(
      applyAnchoredEditsToString(css, [
        { oldString: "margin: 0", newString: "margin: 1rem 0" },
        { oldString: "color: red", newString: "color: rebeccapurple" },
      ]),
    ).toBe(".vault-md-h1 { color: rebeccapurple; }\n.vault-md-p { margin: 1rem 0; }\n");
  });

  it("refuses missing, ambiguous, empty and overlapping anchors", () => {
    expect(() => applyAnchoredEditsToString(css, [{ oldString: "blue", newString: "x" }])).toThrow(/not found/);
    expect(() => applyAnchoredEditsToString(css, [{ oldString: "vault-md", newString: "x" }])).toThrow(/ambiguous/);
    expect(() => applyAnchoredEditsToString(css, [{ oldString: "", newString: "x" }])).toThrow(/empty/);
    expect(() =>
      applyAnchoredEditsToString(css, [
        { oldString: "color: red", newString: "a" },
        { oldString: "red; }", newString: "b" },
      ]),
    ).toThrow(/overlap/);
  });

  it("matches the Y.Text version", () => {
    const edits = [
      { oldString: ".vault-md-h1", newString: ".vault-md-h2" },
      { oldString: "margin: 0", newString: "padding: 0" },
    ];
    const ydoc = new Y.Doc();
    const ytext = ydoc.getText("t");
    ytext.insert(0, css);
    expect(applyAnchoredEdits(ytext, edits)).toBe(2);
    expect(applyAnchoredEditsToString(css, edits)).toBe(ytext.toString());
  });
});

describe("what a failed anchor says", () => {
  const text = "# Plan\n\nShip the \u201cnew\u201d tool \u2014 soon.\nSame line.\nSame line.\n";
  const fail = (oldString: string) => () => applyAnchoredEditsToString(text, [{ oldString, newString: "x" }]);

  it("shows the real text when only quotes, dashes, spacing or case differ", () => {
    expect(fail('ship the "new"  tool - soon.')).toThrow("Line 3 has this instead; use it as written:\nShip the \u201cnew\u201d tool \u2014 soon.");
  });

  it("asks for another read when the text is not there", () => {
    expect(fail("Something else")).toThrow(/not found.*read that part again/);
  });

  it("says which lines an ambiguous anchor is on", () => {
    expect(fail("Same line.")).toThrow(/ambiguous: it is on lines 4, 5\./);
  });
});
