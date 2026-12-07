import { describe, expect, it } from "vitest";

import {
  BUILT_IN_TEMPLATES,
  fillTemplate,
  findBuiltInTemplate,
  isTemplateAuthoringDocument,
  isTemplatesFolderName,
  localTemplateContext,
} from "@/lib/document-templates";

describe("document templates", () => {
  const context = localTemplateContext(new Date(2026, 10, 24, 9, 5), "Standup");

  it("fills placeholders in the creator's local time", () => {
    expect(context).toEqual({
      now: { year: 2026, month: 11, day: 24, hour: 9, minute: 5, second: 0 },
      title: "Standup",
      folder: "",
      folderPath: "",
      author: "",
    });
    expect(fillTemplate("# {{title}} — {{ weekday }} {{date}} {{time}} {{other}}{{cursor}}", context)).toBe(
      "# Standup — Tuesday 2026-11-24 09:05 {{other}}",
    );
  });

  it("fills the built-in suggested titles", () => {
    expect(fillTemplate(findBuiltInTemplate("journal")!.defaultTitle, context)).toBe("Tuesday 2026-11-24");
    expect(fillTemplate(findBuiltInTemplate("sprint")!.defaultTitle, context)).toBe("Sprint 2026-11-24");
  });

  it("has unique ids and a blank first", () => {
    const ids = BUILT_IN_TEMPLATES.map((template) => template.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(BUILT_IN_TEMPLATES[0].id).toBe("blank");
    expect(findBuiltInTemplate("meeting")?.name).toBe("Meeting notes");
    expect(findBuiltInTemplate("nope")).toBeNull();
  });

  it("recognises a Templates folder", () => {
    expect(isTemplatesFolderName(" templates ")).toBe(true);
    expect(isTemplatesFolderName("Templates 2")).toBe(false);
    // Where the editor offers macro completions: a `.template`, or a document
    // filed directly in a Templates folder.
    expect(isTemplateAuthoringDocument(" .Template ", null)).toBe(true);
    expect(isTemplateAuthoringDocument("Meeting", "Work/Templates")).toBe(true);
    expect(isTemplateAuthoringDocument("Meeting", "Templates/Old")).toBe(false);
    expect(isTemplateAuthoringDocument("Meeting", null)).toBe(false);
  });
});
