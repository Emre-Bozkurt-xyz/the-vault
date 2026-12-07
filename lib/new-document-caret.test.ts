import { afterEach, describe, expect, it, vi } from "vitest";

import { claimNewDocumentCaret, handOffNewDocumentCaret } from "@/lib/new-document-caret";

describe("new document caret hand-off", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is claimed once, by the document it was handed to", () => {
    handOffNewDocumentCaret("doc-a", { offset: 4, length: 10 });
    expect(claimNewDocumentCaret("doc-b")).toBeNull();
    expect(claimNewDocumentCaret("doc-a")).toEqual({ offset: 4, length: 10 });
    expect(claimNewDocumentCaret("doc-a")).toBeNull();
  });

  it("is replaced by a newer hand-off", () => {
    handOffNewDocumentCaret("doc-a", { offset: 1, length: 2 });
    handOffNewDocumentCaret("doc-b", { offset: 3, length: 4 });
    expect(claimNewDocumentCaret("doc-a")).toBeNull();
    expect(claimNewDocumentCaret("doc-b")).toEqual({ offset: 3, length: 4 });
  });

  it("expires when the document is not opened soon", () => {
    vi.useFakeTimers();
    handOffNewDocumentCaret("doc-a", { offset: 1, length: 2 });
    vi.advanceTimersByTime(16_000);
    expect(claimNewDocumentCaret("doc-a")).toBeNull();
  });
});
