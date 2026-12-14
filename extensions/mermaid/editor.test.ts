import { describe, expect, it } from "vitest";

import { runCommand } from "@/lib/extension-api/testing";

import editor, { STARTER } from "./editor";

describe("vault.mermaid editor", () => {
  it("inserts a diagram on its own lines", async () => {
    const result = await runCommand(editor, "vault.mermaid.insert", "Text|");
    expect(result.markdown).toBe(`Text\n\n${STARTER}\n`);
  });
});
