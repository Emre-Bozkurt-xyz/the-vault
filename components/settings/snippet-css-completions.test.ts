import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { CompletionContext } from "@codemirror/autocomplete";
import { css } from "@codemirror/lang-css";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { calloutTypes, snippetClasses } from "@/lib/snippets/classes";
import { compileSnippet } from "@/lib/snippets/compile";
import { isKnownSnippetVariable, snippetVariables } from "@/lib/snippets/variables";
import { snippetCompletionSource } from "./snippet-css-completions";

async function labels(marked: string) {
  const pos = marked.indexOf("|");
  const state = EditorState.create({ doc: marked.slice(0, pos) + marked.slice(pos + 1), extensions: [css()] });
  ensureSyntaxTree(state, state.doc.length, 5000);
  const result = await snippetCompletionSource(new CompletionContext(state, pos, false));
  const typed = result ? state.sliceDoc(result.from, pos) : "";
  return result?.options.map((option) => option.label).filter((label) => label.startsWith(typed)) ?? [];
}

const guide = readFileSync(fileURLToPath(new URL("../../content/docs/customization/css-snippets.md", import.meta.url)), "utf8");

describe("snippet editor completion", () => {
  it("offers the document's classes, callout types, :scope and themes", async () => {
    expect((await labels(".|"))[0]).toBe("vault-md-h1");
    expect(await labels(".vault-md-block|")).toEqual(["vault-md-blockquote"]);
    expect(await labels('.callout[data-callout-resolved="wa|"]')).toEqual(["warning"]);
    expect((await labels(":|")).slice(0, 2)).toEqual(["scope", "theme(dark)"]);
    expect(await labels(":theme(dark) :sc|")).toEqual(["scope"]);
    expect(await labels(".vault-md-link:ho|")).toContain("hover");
  });

  it("offers only properties the compiler keeps, fewer on the document itself", async () => {
    expect(await labels(".vault-md-p { be| }")).toEqual([]);
    expect(await labels(".vault-md-p { pad| }")).toContain("padding");
    expect(await labels(":scope { pad| }")).toEqual([]);
    expect(await labels(":theme(dark) :scope { col| }")).toEqual(["color"]);
  });

  it("offers Vault's variables and the snippet's own", async () => {
    expect((await labels(".vault-md-p { color: var(|) }"))[0]).toBe("--foreground");
    expect(await labels(":scope { --snip-ink: #123456 }\n.vault-md-p { color: var(--sn|) }")).toEqual(["--snip-ink"]);
    expect(await labels(".vault-md-p { color: | }")).not.toContain("var(--callout-color)");
  });
});

describe("what it offers is real", () => {
  it("lists exactly the classes in the guide's tables", () => {
    const listed = new Set<string>();
    for (const row of guide.matchAll(/^\| (`\.[^|]+)\|/gm)) {
      let base = "";
      for (const [, name] of row[1].matchAll(/`(\.?-{0,2}[a-z][\w-]*)`/g)) {
        if (name.startsWith(".")) listed.add((base = name.slice(1)));
        // "`.vault-asset-file-icon` / `-body`" names a sibling; "(+ `-static`)" a variant.
        else if (row[1].includes("(+")) listed.add(base + name);
        else listed.add(base.replace(/-[a-z]+$/, name === "-grid" || base === "vault-asset-group" ? "$&" : "") + name);
      }
    }
    for (const level of [2, 3, 4, 5]) listed.add(`vault-md-h${level}`);
    expect(Object.keys(snippetClasses).sort()).toEqual([...listed].sort());
  });

  it("offers variables and classes that compile without a word", () => {
    for (const { name } of snippetVariables) expect(isKnownSnippetVariable(name), name).toBe(true);
    const source = Object.keys(snippetClasses).map((name) => `.${name} { color: var(--foreground); }`).join("\n");
    expect(compileSnippet(source).diagnostics.filter((diagnostic) => diagnostic.severity !== "info")).toEqual([]);
    for (const type of calloutTypes) expect(guide).toContain(`| \`${type}\` |`);
  });
});
