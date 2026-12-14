import { CompletionContext, type Completion } from "@codemirror/autocomplete";
import { javascriptLanguage } from "@codemirror/lang-javascript";
import { markdown } from "@codemirror/lang-markdown";
import { pythonLanguage } from "@codemirror/lang-python";
import { StandardSQL } from "@codemirror/lang-sql";
import { ensureSyntaxTree, type Language } from "@codemirror/language";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";

import { resolveCodeLanguage } from "@/lib/code/languages";
import { createCodeCompletionSource } from "./code-source";
import { literalType, pythonModules, sqlTables } from "./languages";

/** Standard libraries, names and words per language (docs/37 steps 4 and 5). */

const grammars: Record<string, Language> = { javascript: javascriptLanguage, python: pythonLanguage, sql: StandardSQL.language };

async function complete(marked: string, explicit = false) {
  const pos = marked.indexOf("|");
  const state = EditorState.create({
    doc: marked.slice(0, pos) + marked.slice(pos + 1),
    extensions: [markdown({ codeLanguages: (info) => grammars[resolveCodeLanguage(info)?.id ?? ""] ?? null })],
  });
  ensureSyntaxTree(state, state.doc.length, 5000);
  const result = await createCodeCompletionSource({ opensByItself: true })(new CompletionContext(state, pos, explicit));
  const typed = result ? state.sliceDoc(result.from, pos) : "";
  const boost = (label: string) => result?.options.find((option) => option.label === label)?.boost ?? 0;
  const options = result?.options.filter((option) => option.label.startsWith(typed)) ?? [];
  /** The document after accepting an option. */
  const accept = (label: string) => {
    const option = options.find((candidate) => candidate.label === label)!;
    if (typeof option.apply !== "function") {
      return state.update({ changes: { from: result!.from, to: pos, insert: option.apply ?? option.label } }).state;
    }
    let next = state;
    const view = { state, dispatch: (spec: TransactionSpec) => (next = state.update(spec).state) } as unknown as EditorView;
    option.apply(view, option as Completion, result!.from, pos);
    return next;
  };
  return { labels: options.map((option) => option.label), accept, boost };
}

const fence = (info: string, body: string) => `\`\`\`${info}\n${body}\n\`\`\`\n`;
const labels = async (info: string, body: string, explicit = false) => (await complete(fence(info, body), explicit)).labels;

describe("java", () => {
  it("offers words, the block's names and classes", async () => {
    expect(await labels("java", "class A { int counter; void f() { cou| } }")).toEqual(["counter"]);
    expect(await labels("java", "pub|")).toEqual(["public"]);
    expect(await labels("java", "ArrayL|")).toEqual(["ArrayList"]);
  });

  it("ranks everyday packages first", async () => {
    const { boost } = await complete(fence("java", "Array|"));
    expect(boost("ArrayList")).toBeGreaterThan(boost("ArrayBlockingQueue"));
  });

  it("knows what is static, and stays quiet about a variable's type", async () => {
    expect(await labels("java", "Math.ma|")).toEqual(["max"]);
    expect(await labels("java", "Map.En|")).toContain("Entry");
    expect(await labels("java", "xs.|")).toEqual([]);
  });

  it("completes imports, and adds the one a class needs", async () => {
    expect(await labels("java", "import java.util.ArrayL|")).toEqual(["java.util.ArrayList"]);
    const first = (await complete(fence("java", "class A {\n  ArrayL|\n}"))).accept("ArrayList");
    expect(first.doc.toString()).toBe(fence("java", "import java.util.ArrayList;\nclass A {\n  ArrayList\n}"));
    expect(first.sliceDoc(first.selection.main.head - 9, first.selection.main.head)).toBe("ArrayList");
    const second = (await complete(fence("java", "import java.util.Map;\n\nclass A { Lis| }"))).accept("List");
    expect(second.doc.toString()).toContain("import java.util.Map;\nimport java.util.List;\n\nclass A { List }");
    for (const there of ["import java.util.List;", "import java.util.*;"]) {
      const same = (await complete(fence("java", `${there}\nclass A { Lis| }`))).accept("List");
      expect(same.doc.toString()).toBe(fence("java", `${there}\nclass A { List }`));
    }
  });

  it("keeps a list's indentation on the line it adds", async () => {
    const next = (await complete("- item\n\n  ```java\n  class A { Lis| }\n  ```\n")).accept("List");
    expect(next.doc.toString()).toBe("- item\n\n  ```java\n  import java.util.List;\n  class A { List }\n  ```\n");
  });
});

describe("c and c++", () => {
  it("offers headers and directives", async () => {
    expect(await labels("c", "#include <stdi|")).toEqual(["stdint.h", "stdio.h"]);
    expect(await labels("cpp", "#include <vec|")).toEqual(["vector"]);
    expect(await labels("c", "#inc|")).toEqual(["include"]);
    expect((await complete(fence("c", "#include <stdio|"))).accept("stdio.h").doc.toString()).toContain("#include <stdio.h>");
  });

  it("offers std:: names and includes what they need", async () => {
    expect(await labels("cpp", "std::vec|")).toEqual(["vector"]);
    expect(await labels("cpp", "std::chrono::milli|")).toEqual(expect.arrayContaining(["milliseconds"]));
    expect(await labels("cpp", "std::|")).toContain("chrono");
    const next = (await complete(fence("cpp", "#include <iostream>\n\nint main() { std::vec| }"))).accept("vector");
    expect(next.doc.toString()).toContain("#include <iostream>\n#include <vector>\n\nint main() { std::vector }");
  });

  it("offers bare names only after using namespace std", async () => {
    expect(await labels("cpp", "int main() { vecto| }")).toEqual([]);
    expect(await labels("cpp", "using namespace std;\nint main() { vecto| }")).toContain("vector");
    const c = (await complete(fence("c", "int main(void) { print| }"))).accept("printf");
    expect(c.doc.toString()).toBe(fence("c", "#include <stdio.h>\nint main(void) { printf }"));
  });

  it("offers the block's own fields after a dot or arrow", async () => {
    expect(await labels("c", "struct P { int width; };\nint f(struct P *p) { return p->wi| }")).toEqual(["width"]);
  });
});

describe("haskell", () => {
  it("offers the Prelude, words and names", async () => {
    expect(await labels("haskell", "main = putS|")).toEqual(["putStr", "putStrLn"]);
    expect(await labels("haskell", "double' x = x * 2\nmain = print (dou|")).toContain("double'");
  });

  it("offers a module's names once it is imported, the way it is imported", async () => {
    expect(await labels("haskell", "main = print (sor|")).toEqual([]);
    expect(await labels("haskell", "import Data.List\nmain = print (sor|")).toEqual(["sort", "sortBy", "sortOn"]);
    expect(await labels("haskell", "import qualified Data.Map as M\nmain = print (M.fromLis|")).toContain("fromList");
    expect(await labels("haskell", "import qualified Data.Map as M\nmain = print (foldrWithK|")).toEqual([]);
    expect(await labels("haskell", "import Data.List (sor|")).toContain("sortBy");
    expect(await labels("haskell", "import Data.Ch|")).toEqual(["Data.Char"]);
  });
});

describe("c# and shell", () => {
  it("offer words and names", async () => {
    expect(await labels("csharp", "var total = 1;\nfore|")).toEqual(["foreach"]);
    expect(await labels("csharp", "var total = 1;\nto|")).toEqual(["total"]);
  });

  it("keep shell quiet but for variables", async () => {
    expect(await labels("bash", "ec|")).toEqual([]);
    expect(await labels("bash", "ec|", true)).toEqual(["echo"]);
    expect(await labels("bash", 'name=Ada\nfor file in *; do :; done\necho "$|')).toEqual(expect.arrayContaining(["name", "file", "HOME"]));
  });
});

describe("python", () => {
  it("offers modules and their members, under the names the block gives them", async () => {
    expect(await labels("python", "import ma|")).toContain("math");
    expect(await labels("python", "from coll|")).toEqual(["collections", "collections.abc"]);
    expect(await labels("python", "from math import sq|")).toEqual(["sqrt"]);
    expect(await labels("python", "import math\nmath.sq|")).toEqual(["sqrt"]);
    expect(await labels("python", "import itertools as it\nit.acc|")).toEqual(["accumulate"]);
    expect(await labels("python", "from os import path\npath.joi|")).toEqual(["join"]);
    expect(await labels("python", "math.sq|")).toEqual([]);
  });

  it("offers a literal's methods, and only where it is certain", async () => {
    expect(await labels("python", "xs = [1, 2]\nxs.app|")).toEqual(["append"]);
    expect(await labels("python", 'name = "Ada"\nname.up|')).toEqual(["upper"]);
    expect(await labels("python", "xs = load()\nxs.app|")).toEqual([]);
    expect(literalType("a = {}\n", "a")).toBe("dict");
    expect(literalType("a = {1, 2}\n", "a")).toBe("set");
    expect(literalType("a: list[int] = []\n", "a")).toBe("list");
    for (const source of ["a = []\na = None\n", "a = []\nfor a in b: pass", "a = []\ndef f(a): pass", "a = [1][0]\n", "a, b = [], 1\n"]) {
      expect(literalType(source, "a"), source).toBeUndefined();
    }
  });

  it("reads imports", () => {
    expect([...pythonModules("import os, sys as s\nfrom collections import deque, abc as a\n")]).toEqual([
      ["os", "os"],
      ["s", "sys"],
      ["deque", "collections.deque"],
      ["a", "collections.abc"],
    ]);
  });
});

describe("javascript", () => {
  it("offers Node's globals, and nothing a browser has alone", async () => {
    expect(await labels("js", "Math.ma|")).toEqual(["max"]);
    expect(await labels("js", "structured|")).toEqual(["structuredClone"]);
    expect(await labels("js", "docum|")).toEqual([]);
    expect(await labels("js", '"Math.ma|"')).toEqual([]);
  });
});

describe("sql", () => {
  it("offers tables and columns from every block of the note", async () => {
    const note = `${fence("sql", "CREATE TABLE users (id INT, email VARCHAR(20), PRIMARY KEY (id));")}\nText.\n\n`;
    expect((await complete(note + fence("sql", "SELECT * FROM us|"))).labels).toContain("users");
    expect((await complete(note + fence("sql", "SELECT em| FROM users"))).labels).toContain("email");
    expect((await complete(note + fence("sql", "SELECT users.|"))).labels.sort()).toEqual(["email", "id"]);
  });

  it("reads a table's columns, not its constraints", () => {
    expect(sqlTables('create table if not exists "a" (x numeric(1, 2), -- note\n y text, unique (x, y))')).toEqual({ a: ["x", "y"] });
  });
});

describe("json and yaml", () => {
  it("offer the keys in use, when asked", async () => {
    const body = '{ "name": 1, "nested": { "na|" } }';
    expect(await labels("json", body)).toEqual([]);
    expect(await labels("json", body, true)).toEqual(["name"]);
    expect(await labels("yaml", "name: a\nother:\n  - na|", true)).toEqual(["name"]);
  });
});

describe("comments and strings", () => {
  it("stay quiet", async () => {
    for (const [info, body] of [
      ["java", "// pub|"],
      ["java", "/* pub|"],
      ["java", 'String s = "pub|"'],
      ["java", 'String s = "pub|'],
      ["c", "/* ret| */"],
      ["haskell", "-- mai|\nmain = 1"],
      ["haskell", "{- putS| -}"],
      ["python", "# import ma|"],
    ]) {
      expect(await labels(info, body), body).toEqual([]);
    }
    expect(await labels("java", '/* note */ pub|')).toEqual(["public"]);
  });
});
