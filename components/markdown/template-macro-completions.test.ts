import { describe, expect, it } from "vitest";
import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";

import {
  openMacroAt,
  templateMacroAuthoring,
  templateMacroChoices,
  templateMacroCompletionSource,
} from "./template-macro-completions";

// Sunday 6 December 2026, 14:07.
const now = { year: 2026, month: 12, day: 6, hour: 14, minute: 7, second: 9 };

/** A state from text with `‸` marking the cursor. */
function stateAt(marked: string, authoring = true) {
  const pos = marked.indexOf("‸");
  return EditorState.create({
    doc: marked.replace("‸", ""),
    selection: { anchor: pos },
    extensions: [templateMacroAuthoring.of(authoring)],
  });
}

function choicesAt(marked: string) {
  const state = stateAt(marked);
  return templateMacroChoices(state, state.selection.main.head, now);
}

const labelsAt = (marked: string) => choicesAt(marked)?.choices.map((choice) => choice.label) ?? null;

/** Chooses the row labelled `label`; the document afterwards, with `‸` at the cursor. */
function choose(marked: string, label: string) {
  const state = stateAt(marked);
  const choice = templateMacroChoices(state, state.selection.main.head, now)?.choices.find(
    (candidate) => candidate.label === label,
  );
  if (!choice) throw new Error(`no choice "${label}"`);
  const spec = choice.change(state);
  if (!spec) throw new Error("no change");
  const next = state.update(spec).state;
  const head = next.selection.main.head;
  const text = next.doc.toString();
  return `${text.slice(0, head)}‸${text.slice(head)}`;
}

describe("openMacroAt", () => {
  it("finds the macro being written, closed or not", () => {
    const open = stateAt("Made {{da‸");
    expect(openMacroAt(open, open.selection.main.head)).toEqual({ from: 5, body: "da", rest: "", closeTo: null });
    const closed = stateAt("Made {{da‸te}} here");
    expect(openMacroAt(closed, closed.selection.main.head)).toEqual({ from: 5, body: "da", rest: "te", closeTo: 13 });
  });

  it("is null outside a macro, after a closed one, and across lines", () => {
    for (const marked of ["plain ‸text", "{{date}} and‸", "{{date\n‸", "{ {da‸"]) {
      const state = stateAt(marked);
      expect(openMacroAt(state, state.selection.main.head)).toBeNull();
    }
  });
});

describe("macro names", () => {
  it("lists every macro after {{, with what each gives now", () => {
    const result = choicesAt("{{‸}}");
    expect(result?.from).toBe(0);
    expect(result?.choices.map((choice) => choice.label)).toEqual([
      "{{title}}",
      "{{date}}",
      "{{date:…}}",
      "{{date+1d}}",
      "{{date-1d}}",
      "{{date+1w}}",
      "{{time}}",
      "{{time:…}}",
      "{{weekday}}",
      "{{folder}}",
      "{{folderPath}}",
      "{{author}}",
      "{{cursor}}",
    ]);
    const details = Object.fromEntries(result!.choices.map((choice) => [choice.label, choice.detail]));
    expect(details["{{date}}"]).toBe("Today · 2026-12-06");
    expect(details["{{date+1d}}"]).toBe("Tomorrow · Mon, Dec 7");
    expect(details["{{time}}"]).toBe("Now · 14:07");
    expect(details["{{weekday}}"]).toBe("Today's weekday · Sunday");
  });

  it("filters by the name typed, any case", () => {
    expect(labelsAt("{{F‸")).toEqual(["{{folder}}", "{{folderPath}}"]);
    expect(labelsAt("{{ ti‸")).toEqual(["{{title}}", "{{time}}", "{{time:…}}"]);
    expect(labelsAt("{{zz‸")).toBeNull();
  });

  it("replaces the whole macro, whether or not it was closed", () => {
    expect(choose("# {{ti‸", "{{title}}")).toBe("# {{title}}‸");
    expect(choose("# {{‸}} x", "{{cursor}}")).toBe("# {{cursor}}‸ x");
    expect(choose("{{da‸te}}", "{{date+1d}}")).toBe("{{date+1d}}‸");
  });

  it("leaves the caret inside a macro that takes a format, and reopens", () => {
    expect(choose("{{da‸}}", "{{date:…}}")).toBe("{{date:‸}}");
    expect(choicesAt("{{da‸}}")?.choices.find((choice) => choice.label === "{{date:…}}")?.reopen).toBe(true);
  });
});

describe("offsets", () => {
  it("offers the units for the number typed, with the day they land on", () => {
    const result = choicesAt("{{date+3‸}}");
    expect(result?.choices.map((choice) => [choice.label, choice.detail])).toEqual([
      ["{{date+3d}}", "3 days later · Wed, Dec 9"],
      ["{{date+3w}}", "3 weeks later · Sun, Dec 27"],
      ["{{date+3M}}", "3 months later · Sat, Mar 6"],
      ["{{date+3y}}", "3 years later · Thu, Dec 6"],
    ]);
    expect(labelsAt("{{date-‸")).toEqual(["{{date-1d}}", "{{date-1w}}", "{{date-1M}}", "{{date-1y}}"]);
    expect(choicesAt("{{date-‸")?.choices[0].detail).toBe("1 day earlier · Sat, Dec 5");
  });

  it("fills the macro in", () => {
    expect(choose("Due {{date+2‸}}.", "{{date+2w}}")).toBe("Due {{date+2w}}‸.");
  });

  it("offers nothing for other macros or a zero", () => {
    expect(labelsAt("{{title+‸")).toBeNull();
    expect(labelsAt("{{date+0‸")).toBeNull();
  });
});

describe("formats", () => {
  it("offers ready formats, then every token, each with a preview", () => {
    const result = choicesAt("{{date:‸}}");
    const rows = result!.choices.map((choice) => [choice.label, choice.detail]);
    expect(rows.slice(0, 3)).toEqual([
      ["YYYY-MM-DD", "2026-12-06"],
      ["MMMM D, YYYY", "December 6, 2026"],
      ["D MMMM YYYY", "6 December 2026"],
    ]);
    expect(rows).toContainEqual(["dddd", "Weekday · Sunday"]);
    expect(rows).toContainEqual(["A", "AM or PM · PM"]);
    expect(labelsAt("{{time:‸")?.slice(0, 2)).toEqual(["HH:mm", "h:mm A"]);
  });

  it("previews what is written so far and closes it", () => {
    const result = choicesAt("{{date:YYYY/MM‸");
    expect(result?.choices[0]).toMatchObject({ label: "{{date:YYYY/MM}}", detail: "2026/12" });
    expect(choose("{{date:YYYY/MM‸", "{{date:YYYY/MM}}")).toBe("{{date:YYYY/MM}}‸");
    expect(choose("{{date:YYYY/MM‸}} x", "{{date:YYYY/MM}}")).toBe("{{date:YYYY/MM}}‸ x");
  });

  it("completes the token being typed and keeps the rest of the format", () => {
    const result = choicesAt("{{date:YYYY-M‸}}");
    expect(result?.from).toBe("{{date:YYYY-".length);
    expect(result?.choices.map((choice) => choice.label)).toEqual([
      "{{date:YYYY-M}}",
      "YYYY-MM-DD",
      "YYYY-MM-DD HH:mm",
      "MMMM",
      "MMM",
      "MM",
    ]);
    expect(choose("{{date:YYYY-M‸}}", "MMMM")).toBe("{{date:YYYY-MMMM‸}}");
    expect(choose("{{date:YYYY-M‸}}", "YYYY-MM-DD")).toBe("{{date:YYYY-MM-DD}}‸");
  });

  it("uses the offset's day for previews and keeps the offset when a format is chosen", () => {
    expect(choicesAt("{{date+1d:‸}}")?.choices[0]).toMatchObject({ label: "YYYY-MM-DD", detail: "2026-12-07" });
    expect(choose("{{date+1d:‸}}", "ddd, MMM D")).toBe("{{date+1d:ddd, MMM D}}‸");
  });

  it("offers no tokens inside [literal text]", () => {
    expect(labelsAt("{{date:[Week of D‸")).toEqual(["{{date:[Week of D}}"]);
    expect(labelsAt("{{date:[Week of] D‸")).toContain("DD");
  });
});

describe("templateMacroCompletionSource", () => {
  it("is off outside a template document", () => {
    const on = stateAt("{{‸}}");
    const off = stateAt("{{‸}}", false);
    expect(templateMacroCompletionSource(new CompletionContext(on, 2, false))?.options.length).toBe(13);
    expect(templateMacroCompletionSource(new CompletionContext(off, 2, false))).toBeNull();
  });
});
