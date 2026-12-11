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
