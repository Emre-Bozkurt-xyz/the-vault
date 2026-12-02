import { beforeEach, describe, expect, it } from "vitest";

import {
  maxClosedTabs,
  recordClosedTab,
  resetClosedTabs,
  takeReopenableTab,
} from "@/components/workspace/closed-tabs";
import type { WorkspaceTab } from "@/components/workspace/workspace-types";

const tab = (n: number): WorkspaceTab => ({
  id: `/docs/${n}`,
  href: `/docs/${n}`,
  title: `Doc ${n}`,
  type: "document",
});

beforeEach(resetClosedTabs);

describe("closed tabs", () => {
  it("reopens the most recently closed tab first", () => {
    recordClosedTab(tab(1), 0);
    recordClosedTab(tab(2), 1);
    expect(takeReopenableTab(new Set())?.tab.href).toBe("/docs/2");
    expect(takeReopenableTab(new Set())?.tab.href).toBe("/docs/1");
    expect(takeReopenableTab(new Set())).toBeNull();
  });

  it("skips tabs that are open again", () => {
    recordClosedTab(tab(1), 0);
    recordClosedTab(tab(2), 1);
    expect(takeReopenableTab(new Set(["/docs/2"]))?.tab.href).toBe("/docs/1");
  });

  it("keeps the original position", () => {
    recordClosedTab(tab(3), 4);
    expect(takeReopenableTab(new Set())?.index).toBe(4);
  });

  it("caps the stack, dropping the oldest", () => {
    for (let n = 0; n < maxClosedTabs + 5; n++) recordClosedTab(tab(n), 0);
    let count = 0;
    let oldest = "";
    for (let e = takeReopenableTab(new Set()); e; e = takeReopenableTab(new Set())) {
      count++;
      oldest = e.tab.href;
    }
    expect(count).toBe(maxClosedTabs);
    expect(oldest).toBe("/docs/5");
  });

  it("does not stack the same tab twice", () => {
    recordClosedTab(tab(1), 0);
    recordClosedTab(tab(1), 2);
    expect(takeReopenableTab(new Set())?.index).toBe(2);
    expect(takeReopenableTab(new Set())).toBeNull();
  });
});
