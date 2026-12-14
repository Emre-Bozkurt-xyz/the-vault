import { CompletionContext, type Completion } from "@codemirror/autocomplete";
import { cssLanguage } from "@codemirror/lang-css";
import { html, htmlLanguage } from "@codemirror/lang-html";
import { javascriptLanguage, tsxLanguage } from "@codemirror/lang-javascript";
import { markdown } from "@codemirror/lang-markdown";
import { pythonLanguage } from "@codemirror/lang-python";
import { StandardSQL } from "@codemirror/lang-sql";
import { ensureSyntaxTree, type Language } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { resolveCodeLanguage } from "@/lib/code/languages";
import { createCodeCompletionSource, fenceBodyAt } from "./code-source";

const grammars: Record<string, Language> = {
  css: cssLanguage,
  html: htmlLanguage,
  svg: htmlLanguage,
  javascript: javascriptLanguage,
  typescript: tsxLanguage,
  python: pythonLanguage,
  sql: StandardSQL.language,
};

/** The editor's Markdown, with each fence's grammar there at once instead of loaded. */
function at(marked: string) {
  const pos = marked.indexOf("|");
  const state = EditorState.create({
    doc: marked.slice(0, pos) + marked.slice(pos + 1),
    extensions: [
      markdown({
        codeLanguages: (info) => grammars[resolveCodeLanguage(info)?.id ?? ""] ?? null,
        htmlTagLanguage: html({ matchClosingTags: false, selfClosingTags: true }),
      }),
    ],
  });
  ensureSyntaxTree(state, state.doc.length, 5000);
  return { state, pos };
}

async function complete(marked: string, { explicit = false, opensByItself = true } = {}) {
  const { state, pos } = at(marked);
  const result = await createCodeCompletionSource({ opensByItself })(new CompletionContext(state, pos, explicit));
  if (!result) return null;
  const typed = state.sliceDoc(result.from, pos).toLowerCase();
  const options = result.options.filter((option) => option.label.toLowerCase().startsWith(typed));
  return { typed, options, labels: options.map((option) => option.label) };
}

const fence = (info: string, body: string) => `Text.\n\n\`\`\`${info}\n${body}\n\`\`\`\n`;
const labels = async (info: string, body: string, options?: Parameters<typeof complete>[1]) =>
  (await complete(fence(info, body), options))?.labels ?? [];
/** What accepting an option writes. */
const written = (option?: Completion) => (typeof option?.apply === "string" ? option.apply : option?.label);

describe("css blocks", () => {
  it("offer properties, never HTML tags", async () => {
    const found = await labels("css", "a {\n  col|\n}");
    expect(found).toContain("color");
    expect(found).toContain("column-gap");
    expect(found).not.toContain("col");
    expect(found).not.toContain("colgroup");
    expect(await labels("css", "a {\n  di|\n}")).toContain("display");
  });

  it("write the colon, unless it is there", async () => {
    const option = async (body: string) => (await complete(fence("css", body)))!.options.find(({ label }) => label === "color");
    expect(written(await option("a { colo| }"))).toBe("color: ");
    expect(written(await option("a { colo|: red }"))).toBe("color");
  });

  it("offer the property's own values", async () => {
    const found = await labels("css", "a {\n  display: |\n}");
    expect(found).toEqual(expect.arrayContaining(["flex", "grid", "none"]));
    expect(found).not.toContain("bold");
    expect(await labels("css", "a { font-weight: bo| }")).toEqual(["bold", "bolder"]);
  });

  it("know only the variables the block defines", async () => {
    expect(await labels("css", ":root { --brand: #f00 }\na { color: var(|) }")).toEqual(["--brand"]);
    expect(await labels("css", ":root { --brand: #f00 }\na { color: | }")).toContain("var(--brand)");
    expect(await labels("css", "a { color: | }")).not.toContain("var(--chart-1)");
  });

  it("stay quiet in comments, outside rules on one letter, and after a rule", async () => {
    expect(await labels("css", "/* col| */")).toEqual([]);
    expect(await labels("css", "a { c| }")).toEqual([]);
    expect(await labels("css", "a { color: red }\n|")).toEqual([]);
  });
});

describe("drawn blocks", () => {
  it("offer Vault's variables in CSS, in their order", async () => {
    for (const [info, body] of [
      ["svg", "<svg><style>.a { fill: var(|) }</style></svg>"],
      ["html render", "<style>\n.a { color: var(|) }\n</style>"],
      ["html render", '<p style="color: var(|)">x</p>'],
    ] as const) {
      expect((await labels(info, body)).slice(0, 2), body).toEqual(["--chart-1", "--chart-2"]);
    }
    expect(await labels("html render", '<p style="font-family: |">x</p>')).toContain("var(--font-heading)");
  });

  it("offer colours in fill and stroke, closing the quote", async () => {
    const open = (await complete(fence("svg", '<svg><rect fill="|/></svg>')))!;
    expect(open.labels[0]).toBe("var(--chart-1)");
    expect(open.labels).toEqual(expect.arrayContaining(["currentColor", "none"]));
    expect(written(open.options[0])).toBe('var(--chart-1)"');
    const closed = (await complete(fence("svg", '<svg><linearGradient id="g"/><rect stroke="|"/></svg>')))!;
    expect(written(closed.options[0])).toBe("var(--chart-1)");
    expect(closed.labels).toContain("url(#g)");
  });

  it("give every Vault colour a swatch source, and fonts none", async () => {
    const { options } = (await complete(fence("svg", "<svg><style>.a { fill: var(|) }</style></svg>")))!;
    const swatch = (name: string) => "swatch" in options.find(({ label }) => label === name)! && (options.find(({ label }) => label === name) as { swatch?: unknown }).swatch;
    expect(swatch("--chart-1")).toBeTypeOf("function");
    expect(swatch("--font-sans")).toBeFalsy();
  });

  it("offer SVG's tags and attributes, not HTML's", async () => {
    expect(await labels("svg", '<svg viewBox="0 0 1 1">\n<re|\n</svg>')).toEqual(["rect"]);
    expect(await labels("svg", "<sv|")).toEqual(["svg"]);
    expect(await labels("svg", "<svg><rect r| /></svg>")).toEqual(expect.arrayContaining(["rx", "ry"]));
    expect(await labels("svg", "<svg><rect on| /></svg>")).toEqual([]);
    expect(await labels("html render", "<div><svg><ci|</svg></div>")).toContain("circle");
    const inHtml = await labels("html render", "<div>\n<se|\n</div>");
    expect(inHtml).toContain("section");
  });

  it("offer the block's ids and classes", async () => {
    expect(await labels("svg", '<svg><style>.bar { fill: red }</style><rect class="|"/></svg>')).toEqual(["bar"]);
    expect(await labels("svg", '<svg><g id="dot"/><use href="#|"/></svg>')).toEqual(["#dot"]);
  });
});

describe("plain markup", () => {
  it("is a sample: HTML's names, none of Vault's variables", async () => {
    expect(await labels("html", '<p style="color: |">x</p>')).not.toContain("var(--chart-1)");
    expect(await labels("html", "<style>\n a { col| }\n</style>")).toContain("color");
    expect(await labels("html", "<sec|")).toEqual(["section"]);
  });
});

describe("programming languages", () => {
  it("offer names from the block and the language's own", async () => {
    expect(await labels("js", "const total = 1;\nfunction f() { to| }")).toContain("total");
    expect(await labels("js", "ret|")).toEqual(["return"]);
    expect(await labels("ts", "inter|")).toContain("interface");
    expect(await labels("html render", "<script>\nconst total = 1;\nto|\n</script>")).toContain("total");
    expect(await labels("python", "total = 1\nto|")).toContain("total");
    expect(await labels("python", "pr|")).toContain("print");
    expect(await labels("python", "def f():\n    ret|")).toContain("return");
  });

  it("offer SQL's keywords in the case in use", async () => {
    expect(await labels("sql", "sel|")).toContain("select");
    expect(await labels("sql", "SELECT a FR|")).toContain("FROM");
  });

  it("stay quiet in strings and comments, and while a name is being made up", async () => {
    expect(await labels("js", "// ret|")).toEqual([]);
    expect(await labels("js", 'const a = "ret|"')).toEqual([]);
    expect(await labels("js", "const re| = 1")).toEqual([]);
    expect(await labels("python", "# ret|")).toEqual([]);
  });

  it("offer no HTML tags where nothing is known", async () => {
    for (const info of ["haskell", "csharp", "bash", "", "json", "markdown"]) {
      const found = await labels(info, "x <|", { explicit: true });
      expect(found.filter((label) => /^<|^(abbr|div|span)$/.test(label)), info).toEqual([]);
    }
  });
});

describe("where and when", () => {
  it("can be kept from opening by itself", async () => {
    expect(await labels("js", "ret|", { opensByItself: false })).toEqual([]);
    expect(await labels("js", "ret|", { opensByItself: false, explicit: true })).toEqual(["return"]);
  });

  it("works in lists and quotes, without multi-line snippets in a quote", async () => {
    expect((await complete("- item\n\n  ```js\n  ret|\n  ```\n"))?.labels).toEqual(["return"]);
    const quoted = (await complete("> ```js\n> fo|\n> ```\n"))!;
    expect(quoted.options.every((option) => typeof option.apply !== "function")).toBe(true);
  });

  it("knows the body from the fence's own lines", () => {
    const body = (marked: string) => {
      const { state, pos } = at(marked);
      return fenceBodyAt(state, pos) !== null;
    };
    expect(body("```js|\na\n```\n")).toBe(false);
    expect(body("```js\na|\n```\n")).toBe(true);
    expect(body("```js\na\n```|\n")).toBe(false);
    expect(body("text|")).toBe(false);
    expect(body("a `code|` b")).toBe(false);
  });

  it("completes raw HTML in the text as before, and style with what Vault keeps", async () => {
    expect((await complete('<div cla|></div>\n', { explicit: true }))?.labels).toContain("class");
    const style = (await complete('<div style="col|">x</div>\n'))?.labels ?? [];
    expect(style).toEqual(["color", "color-scheme"]);
  });
});
