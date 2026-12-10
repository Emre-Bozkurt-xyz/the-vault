import { describe, expect, it } from "vitest";

import {
  editorPosition,
  expandMacros,
  formatLocalTimestamp,
  isLocalTimestamp,
  localTimestampFrom,
  localTimestampOf,
  parseLocalTimestamp,
  shiftLocalTimestamp,
  usesFolderMacros,
  type LocalTimestamp,
  type MacroContext,
} from "@/lib/template-macros";

const at = (value: string): LocalTimestamp => {
  const parsed = parseLocalTimestamp(value);
  if (!parsed) throw new Error(`bad fixture ${value}`);
  return parsed;
};

// Sunday 6 December 2026, 14:07:09.
const context: MacroContext = {
  now: at("2026-12-06T14:07:09"),
  title: "Lemon marinade",
  folder: "Marinades",
  folderPath: "Food/Marinades",
  author: "Emre",
};

const fill = (text: string, overrides: Partial<MacroContext> = {}) => expandMacros(text, { ...context, ...overrides }).text;

describe("local timestamps", () => {
  it("parses the wall clock the client sends", () => {
    expect(parseLocalTimestamp("2026-12-06T14:07:09")).toEqual({
      year: 2026,
      month: 12,
      day: 6,
      hour: 14,
      minute: 7,
      second: 9,
    });
    expect(parseLocalTimestamp("2028-02-29T23:59:59")?.day).toBe(29);
  });

  it("rejects other shapes and impossible moments", () => {
    for (const value of [
      "2026-12-06",
      "2026-12-06T14:07",
      "2026-12-06T14:07:09Z",
      "2026-12-06T14:07:09+01:00",
      "2026-12-06 14:07:09",
      " 2026-12-06T14:07:09",
      "2026-02-29T10:00:00",
      "2026-02-30T10:00:00",
      "2026-04-31T10:00:00",
      "2026-13-01T10:00:00",
      "2026-00-10T10:00:00",
      "2026-12-00T10:00:00",
      "2026-12-06T24:00:00",
      "2026-12-06T23:60:00",
      "2026-12-06T23:59:60",
      "0000-01-01T00:00:00",
    ]) {
      expect(isLocalTimestamp(value), value).toBe(false);
    }
  });

  it("reads a Date's local components, round trip", () => {
    const date = new Date(2026, 0, 5, 7, 8, 9);
    expect(localTimestampOf(date)).toBe("2026-01-05T07:08:09");
    expect(localTimestampFrom(date)).toEqual(at("2026-01-05T07:08:09"));
  });
});

describe("formatLocalTimestamp", () => {
  const morning = at("2026-03-04T09:05:03");

  it("formats every token", () => {
    expect(formatLocalTimestamp(morning, "YYYY YY MMMM MMM MM M DD D dddd ddd")).toBe(
      "2026 26 March Mar 03 3 04 4 Wednesday Wed",
    );
    expect(formatLocalTimestamp(morning, "HH H hh h mm ss A a")).toBe("09 9 09 9 05 03 AM am");
    expect(formatLocalTimestamp(at("2026-03-04T21:30:00"), "HH h:mm A a")).toBe("21 9:30 PM pm");
  });

  it("uses 12 for midnight and noon on the 12-hour clock", () => {
    expect(formatLocalTimestamp(at("2026-03-04T00:15:00"), "h:mm a")).toBe("12:15 am");
    expect(formatLocalTimestamp(at("2026-03-04T12:15:00"), "hh:mm A")).toBe("12:15 PM");
  });

  it("matches the longest token first", () => {
    expect(formatLocalTimestamp(morning, "MMMMM")).toBe("March3");
    expect(formatLocalTimestamp(morning, "DDD")).toBe("044");
    expect(formatLocalTimestamp(morning, "YYYYYY")).toBe("202626");
  });

  it("keeps [literals] and passes other characters through", () => {
    expect(formatLocalTimestamp(morning, "[Week of] MMM D, YYYY")).toBe("Week of Mar 4, 2026");
    expect(formatLocalTimestamp(morning, "[YYYY]-YYYY")).toBe("YYYY-2026");
    expect(formatLocalTimestamp(morning, "D/M | x_y")).toBe("4/3 | x_y");
    // An unclosed bracket is ordinary text.
    expect(formatLocalTimestamp(morning, "[D")).toBe("[4");
  });
});

describe("shiftLocalTimestamp", () => {
  it("moves by days and weeks across months and years", () => {
    expect(shiftLocalTimestamp(at("2026-12-30T10:00:00"), 3, "d")).toEqual(at("2027-01-02T10:00:00"));
    expect(shiftLocalTimestamp(at("2026-03-01T10:00:00"), -1, "d")).toEqual(at("2026-02-28T10:00:00"));
    expect(shiftLocalTimestamp(at("2028-03-01T10:00:00"), -1, "d")).toEqual(at("2028-02-29T10:00:00"));
    expect(shiftLocalTimestamp(at("2026-12-06T10:00:00"), -2, "w")).toEqual(at("2026-11-22T10:00:00"));
  });

  it("clamps month and year steps to the last day of the month", () => {
    expect(shiftLocalTimestamp(at("2026-01-31T08:00:00"), 1, "M")).toEqual(at("2026-02-28T08:00:00"));
    expect(shiftLocalTimestamp(at("2028-01-31T08:00:00"), 1, "M")).toEqual(at("2028-02-29T08:00:00"));
    expect(shiftLocalTimestamp(at("2026-03-31T08:00:00"), -1, "M")).toEqual(at("2026-02-28T08:00:00"));
    expect(shiftLocalTimestamp(at("2026-11-15T08:00:00"), 3, "M")).toEqual(at("2027-02-15T08:00:00"));
    expect(shiftLocalTimestamp(at("2026-01-15T08:00:00"), -13, "M")).toEqual(at("2024-12-15T08:00:00"));
    expect(shiftLocalTimestamp(at("2028-02-29T08:00:00"), 1, "y")).toEqual(at("2029-02-28T08:00:00"));
    expect(shiftLocalTimestamp(at("2028-02-29T08:00:00"), 4, "y")).toEqual(at("2032-02-29T08:00:00"));
  });

  it("never reads a two-digit year as the 1900s", () => {
    expect(shiftLocalTimestamp(at("2026-06-01T00:00:00"), -1990, "y").year).toBe(36);
  });
});

describe("expandMacros", () => {
  it("keeps the meaning of the original placeholders", () => {
    expect(fill("{{title}} | {{date}} | {{time}} | {{weekday}}")).toBe("Lemon marinade | 2026-12-06 | 14:07 | Sunday");
  });

  it("formats date and time, which differ only in their default", () => {
    expect(fill("{{date:dddd, MMMM D}}")).toBe("Sunday, December 6");
    expect(fill("{{time:h:mm A}}")).toBe("2:07 PM");
    expect(fill("{{time:YYYY}} {{date:HH:mm:ss}}")).toBe("2026 14:07:09");
  });

  it("applies offsets to date and time", () => {
    expect(fill("{{date+1d}}")).toBe("2026-12-07");
    expect(fill("{{date+30d}}")).toBe("2027-01-05");
    expect(fill("{{date-2w:dddd, MMM D}}")).toBe("Sunday, Nov 22");
    expect(fill("{{date+1M}}")).toBe("2027-01-06");
    expect(fill("{{date-1y}}")).toBe("2025-12-06");
    expect(fill("{{time+1d:ddd HH:mm}}")).toBe("Mon 14:07");
    expect(fill("{{date+1M}}", { now: at("2026-01-31T09:00:00") })).toBe("2026-02-28");
  });

  it("fills folder, folder path and author", () => {
    expect(fill("{{folder}} / {{folderPath}} / {{author}}")).toBe("Marinades / Food/Marinades / Emre");
    expect(fill("[{{folder}}][{{folderPath}}]", { folder: "", folderPath: "" })).toBe("[][]");
  });

  it("is case-insensitive in names, case-sensitive in formats and units, and tolerates whitespace", () => {
    expect(fill("{{TITLE}} {{Date}} {{ weekday }} {{FolderPath}} {{folderpath}}")).toBe(
      "Lemon marinade 2026-12-06 Sunday Food/Marinades Food/Marinades",
    );
    expect(fill("{{ date + 1 d : dddd }}")).toBe("Monday");
    expect(fill("{{date:mm}} {{date:MM}}")).toBe("07 12");
    expect(fill("{{date+1m}}")).toBe("{{date+1m}}");
    expect(fill("{{date+1D}}")).toBe("{{date+1D}}");
  });

  it("leaves unknown and malformed macros exactly as written", () => {
    for (const text of [
      "{{other}}",
      "{{ nope }}",
      "{{date:}}",
      "{{date: }}",
      "{{date+}}",
      "{{date+1}}",
      "{{date+1h}}",
      "{{date+12345d}}",
      "{{date++1d}}",
      "{{title:YYYY}}",
      "{{weekday+1d}}",
      "{{cursor:here}}",
      "{{folder+1d}}",
      "{{}}",
      "{{ }}",
      "{{date 1d}}",
      "{{prompt:Name}}",
      "{date}",
      "{{date}",
    ]) {
      expect(fill(text), text).toBe(text);
    }
  });

  it("expands in a single pass", () => {
    expect(fill("# {{title}}", { title: "Notes for {{date}}" })).toBe("# Notes for {{date}}");
    expect(fill("{{author}}", { author: "{{cursor}}" })).toBe("{{cursor}}");
    expect(expandMacros("{{title}}", { ...context, title: "{{cursor}}" }).cursor).toBeNull();
    expect(fill("{{{title}}}")).toBe("{Lemon marinade}");
  });

  it("removes {{cursor}} and reports where the first one was in the filled text", () => {
    expect(expandMacros("No cursor", context)).toEqual({ text: "No cursor", cursor: null });
    const result = expandMacros("# {{title}}\n\n{{ CURSOR }}\n\nEnd {{cursor}}.", context);
    expect(result.text).toBe("# Lemon marinade\n\n\n\nEnd .");
    expect(result.cursor).toBe("# Lemon marinade\n\n".length);
    expect(expandMacros("{{cursor}}", context)).toEqual({ text: "", cursor: 0 });
    expect(expandMacros("{{date}} {{cursor}}", context)).toEqual({ text: "2026-12-06 ", cursor: 11 });
  });

  it("fills the guide's examples", () => {
    expect(fill("Back to [[{{folder}}]]\n")).toBe("Back to [[Marinades]]\n");
    expect(fill("- [ ] Follow up :due[{{date+3d}}]")).toBe("- [ ] Follow up :due[2026-12-09]");
  });
});

describe("usesFolderMacros", () => {
  it("spots folder macros only", () => {
    expect(usesFolderMacros("{{ Folder }}")).toBe(true);
    expect(usesFolderMacros("{{folderPath}}")).toBe(true);
    expect(usesFolderMacros("{{title}} {{folders}}")).toBe(false);
  });
});

describe("editorPosition", () => {
  it("counts a CRLF pair as one character, as the editor does", () => {
    expect(editorPosition("ab\ncd", 3)).toEqual({ offset: 3, length: 5 });
    expect(editorPosition("ab\r\ncd\r\nef", 6)).toEqual({ offset: 5, length: 8 });
    expect(editorPosition("a\rb", 2)).toEqual({ offset: 2, length: 3 });
  });
});

describe("placeAtCursor", () => {
  it("puts content at the cursor as its own block", async () => {
    const { placeAtCursor } = await import("./template-macros");
    expect(placeAtCursor({ text: "[[doc:x|Back to Food]]\n", cursor: 23 }, "Serves 2.\n\n## Ingredients")).toBe(
      "[[doc:x|Back to Food]]\n\nServes 2.\n\n## Ingredients\n",
    );
    expect(placeAtCursor({ text: "# T\n\n\n\n## Notes\n", cursor: 5 }, "Body")).toBe("# T\n\nBody\n\n## Notes\n");
    expect(placeAtCursor({ text: "Header", cursor: null }, "Body\n")).toBe("Header\n\nBody\n");
    expect(placeAtCursor({ text: "", cursor: 0 }, "Body")).toBe("Body\n");
  });
});
