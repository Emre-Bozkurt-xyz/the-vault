import { describe, expect, it } from "vitest";
import { z } from "zod";

import { actionOverview, extensionDetail, type ActionListing } from "@/lib/mcp/extension-actions";

const listing: ActionListing = {
  extensions: [
    { id: "vault.tasks", name: "Tasks", description: "Task lines\n  in documents.", agentGuide: "List before changing." },
  ],
  actions: [
    {
      id: "vault.tasks.listTasks",
      title: "List tasks",
      description: "Lists them.",
      scope: "workspace",
      mutates: false,
      extensionId: "vault.tasks",
      inputSchema: z.toJSONSchema(z.object({ folder: z.string().optional() })),
    },
    {
      id: "vault.tasks.pin",
      title: "Pin",
      description: "Pins it.",
      scope: "document",
      mutates: true,
      extensionId: "vault.tasks",
      inputSchema: z.toJSONSchema(z.object({})),
      documentInstanceCount: 2,
      runnableInDocument: false,
    },
  ],
  disabledExtensions: [
    { id: "vault.kitchen", name: "Kitchen", description: "Pantries.", actions: [{ id: "vault.kitchen.getStock", title: "Stock" }] },
  ],
};

describe("actionOverview", () => {
  it("gives each action a line, and says what is turned off", () => {
    const overview = actionOverview(listing);
    expect(overview).toContain("tasks: Task lines in documents.\n- listTasks: List tasks\n- pin: Pin");
    expect(overview).toContain("- Kitchen: Pantries.");
    expect(overview).not.toContain("folder");
  });

  it("says so when nothing is turned on", () => {
    expect(actionOverview({ ...listing, extensions: [], actions: [] })).toMatch(/^No extension/);
  });
});

describe("extensionDetail", () => {
  it("gives the guide and each action's id, facts and input", () => {
    for (const name of ["tasks", "vault.tasks", "Tasks"]) {
      const detail = extensionDetail(listing, name);
      expect(detail).toMatchObject({ ok: true });
      const text = detail.ok ? detail.text : "";
      expect(text).toContain("List before changing.");
      expect(text).toContain("vault.tasks.listTasks (reads)\nLists them.\ninput: { folder?: string }");
      expect(text).toContain("vault.tasks.pin (changes data, needs documentId, 2 in this document, you cannot run it on this document)");
    }
  });

  it("tells one that is off from one that does not exist", () => {
    expect(extensionDetail(listing, "kitchen")).toEqual({ ok: false, error: expect.stringMatching(/turned off.*Settings/) });
    expect(extensionDetail(listing, "nope")).toEqual({ ok: false, error: expect.stringMatching(/There are: tasks/) });
  });
});
