import { describe, expect, it } from "vitest";

import { documentAtPath, idOfReference, splitDocumentPath } from "@/lib/mcp/document-ref";

const id = "2f164ba1-06f7-4934-9364-541400d19479";
const other = "ffb5c2d1-ce90-4f83-9a5f-4af0a80097f9";

describe("idOfReference", () => {
  it("takes an id, and a link as written in a note", () => {
    for (const ref of [id, ` ${id.toUpperCase()} `, `doc:${id}`, `[[doc:${id}]]`, `[[doc:${id}|Vault]]`, `[[doc:${id}#Status|Vault]]`]) {
      expect(idOfReference(ref)).toBe(id);
    }
  });

  it("leaves a path alone", () => {
    expect(idOfReference("Courses/CS101/Todo")).toBeNull();
    expect(idOfReference(`Notes/${id}`)).toBeNull();
  });
});

describe("splitDocumentPath", () => {
  it("takes the title off the end", () => {
    expect(splitDocumentPath("Courses/CS101/Todo")).toEqual({ title: "Todo", folder: "Courses/CS101" });
    expect(splitDocumentPath(" /Todo/ ")).toEqual({ title: "Todo", folder: undefined });
    expect(() => splitDocumentPath(" / ")).toThrow(/needs a title/);
  });
});

describe("documentAtPath", () => {
  const documents = [
    { id, path: "Courses/CS101/Todo" },
    { id: other, path: "Courses/CS102/Todo" },
  ];

  it("finds a path whatever its case, spacing and outer slashes", () => {
    expect(documentAtPath(documents, "/courses / cs101/todo/").id).toBe(id);
  });

  it("never guesses from a title alone", () => {
    expect(() => documentAtPath(documents, "Todo")).toThrow(/not found/);
    expect(() => documentAtPath(documents, " / ")).toThrow(/not found/);
  });

  it("refuses a path two documents share, and gives their ids", () => {
    const twins = [...documents, { id: other, path: "courses/cs101/todo" }];
    expect(() => documentAtPath(twins, "Courses/CS101/Todo")).toThrow(new RegExp(`${id}, ${other}`));
  });
});
