import { describe, expect, it } from "vitest";

import { typescriptLibrary } from "../../scripts/generate-ts-lib.mjs";
import { nodeGlobals } from "./completion/node-globals";
import node from "./completion/std/javascript.json";
import library from "./completion/ts-lib.json";
import { typedMembers, type BlockLanguage } from "./typescript-completions";

function members(marked: string, language: BlockLanguage = "js") {
  const offset = marked.indexOf("|");
  return typedMembers(marked.slice(0, offset) + marked.slice(offset + 1), offset, language).map((member) => member.name);
}

describe("typedMembers", () => {
  it("knows a variable's type", () => {
    expect(members("const xs = [1, 2];\nxs.|")).toEqual(expect.arrayContaining(["map", "filter", "toSorted", "length"]));
    expect(members("const xs = [1, 2];\nxs.map((x) => x.|)")).toContain("toFixed");
    expect(members('const s = "a";\ns.|')).toContain("padStart");
    expect(members("const user = { name: 'Ada', age: 36 };\nuser.|")).toEqual(["age", "name"]);
    expect(members("class P { x = 1; go() {} }\nnew P().|")).toEqual(["go", "x"]);
    expect(members("const m = new Map();\nm.|")).toContain("entries");
  });

  it("reads TypeScript and JSX", () => {
    expect(members("interface U { id: number; tags: string[] }\ndeclare const u: U;\nu.tags.|", "ts")).toContain("includes");
    expect(members("const A = () => <p>{[1].|}</p>;", "tsx")).toContain("map");
  });

  it("knows Node, and no browser", () => {
    expect(members("console.|")).toContain("table");
    expect(members("process.|")).toContain("argv");
    expect(members("new URL('https://a.b').searchParams.|")).toContain("getAll");
    expect(members("document.|")).toEqual([]);
  });

  it("says nothing when it can't tell", () => {
    expect(members("import x from 'some-package';\nx.|")).toEqual([]);
    expect(members("const name = 1;\nfunction f(a) { a.| }")).toEqual([]);
    expect(members("const a = 1;\n|")).toEqual([]);
  });

  it("answers for the text it is given, not the last one", () => {
    expect(members("const a = 'x';\na.|")).toContain("trim");
    expect(members("const a = 1;\na.|")).not.toContain("trim");
  });
});

describe("its libraries", () => {
  it("are the installed TypeScript's", () => {
    expect(library).toEqual(typescriptLibrary());
  });

  it("describe globals Node really has", () => {
    const known = new Set([...node.globals.map(([, name]) => name)]);
    const described = Array.from(nodeGlobals.matchAll(/^declare (?:var|function) (\w+)/gm), (match) => match[1]);
    expect(described.length).toBeGreaterThan(20);
    for (const name of described) expect(known, name).toContain(name);
    const members = node.members as unknown as Record<string, string[][]>;
    const console = /interface Console \{([^}]*)\}/.exec(nodeGlobals.replace(/\{ depth[^}]*\}/, ""))![1];
    for (const [, name] of console.matchAll(/(\w+)\(/g)) expect(members.console.map((entry) => entry[1])).toContain(name);
  });
});
