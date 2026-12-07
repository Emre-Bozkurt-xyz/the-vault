import { describe, expect, it } from "vitest";

import { templateResultFields } from "@/lib/mcp/template-result";

const template = { id: "11111111-1111-4111-8111-111111111111", path: "Food/.template" };

describe("templateResultFields", () => {
  it("adds nothing when the folder has no readable template", () => {
    expect(templateResultFields({ template: null, applied: false })).toEqual({});
  });

  it("says the template was applied, naming it", () => {
    const fields = templateResultFields({ template, applied: true });
    expect(fields).toMatchObject({ template });
    expect(JSON.stringify(fields)).toContain("started from");
  });

  it("names the template without claiming it was applied when a body was supplied", () => {
    const fields = templateResultFields({ template, applied: false });
    expect(fields).toMatchObject({ template });
    expect(JSON.stringify(fields)).toContain("normally start from");
    expect(JSON.stringify(fields)).not.toContain("was started from");
  });
});
