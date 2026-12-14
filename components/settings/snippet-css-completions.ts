import type { CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { cssCompletionSource } from "@codemirror/lang-css";
import { syntaxTree } from "@codemirror/language";

import { cssCompletions, type CssSurface } from "@/components/markdown/completions/css";
import { textBefore } from "@/components/markdown/completions/shared";
import { calloutTypes, snippetClasses } from "@/lib/snippets/classes";
import { allowedProperties, rootAllowedProperties, snippetThemeConditions } from "@/lib/snippets/properties";
import { snippetVariables } from "@/lib/snippets/variables";

/**
 * Completion for the snippet editor: the document's classes, `:scope` and
 * `:theme()`, Vault's variables with their colour in the theme on screen, and
 * only properties the snippet compiler keeps.
 */
export function snippetCompletionSource(context: CompletionContext) {
  return cssCompletions(context, snippetCss, { from: 0, kind: "sheet", text: context.state.doc.toString() });
}

const snippetCss: CssSurface = {
  variables: snippetVariables,
  resolve: (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || null,
  allowsProperty: (name, context) => (stylesRoot(context) ? rootAllowedProperties : allowedProperties).has(name),
  selectors,
};

/** Whether the rule being written is for the document itself: `:scope { … }`. */
function stylesRoot(context: CompletionContext) {
  for (let node = syntaxTree(context.state).resolveInner(context.pos, -1) as ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null; node; node = node.parent) {
    // A property being typed can itself parse as a nested rule, without a block.
    const block = node.name === "RuleSet" ? node.getChild("Block") : null;
    if (block && block.from < context.pos) return /(^|\s):scope\s*$/.test(context.state.sliceDoc(node.from, block.from));
  }
  return false;
}

function selectors(context: CompletionContext): CompletionResult | null {
  const before = textBefore(context.state, 0, context.pos);

  const type = /\[data-callout-resolved=(["']?)([\w-]*)$/.exec(before);
  if (type) {
    return { from: context.pos - type[2].length, options: calloutTypes.map((label) => ({ label, type: "constant" })), validFor: /^[\w-]*$/ };
  }

  const name = /\.([\w-]*)$/.exec(before);
  if (name) {
    return {
      from: context.pos - name[1].length,
      options: Object.entries(snippetClasses).map(([label, detail], index) => ({
        label,
        detail,
        type: "class",
        sortText: String(index).padStart(3, "0"),
      })),
      validFor: /^[\w-]*$/,
    };
  }

  // `:scope` and `:theme()` are only understood at the start of a selector.
  const pseudo = /(^|[\s,}])(?::theme\([\w-]*\)\s+)?:([\w-]*)$/.exec(before);
  if (!pseudo) return null;
  const word = pseudo[2];
  const shipped = cssCompletionSource(context) as CompletionResult | null;
  return {
    from: context.pos - word.length,
    options: [
      { label: "scope", detail: "the whole document", type: "class", boost: 3 },
      ...Object.keys(snippetThemeConditions).map((theme) => ({ label: `theme(${theme})`, detail: "in this theme", type: "class", boost: 2 })),
      ...(shipped?.options.filter((option) => option.label !== "scope") ?? []),
    ],
    validFor: /^[\w-]*$/,
  };
}
