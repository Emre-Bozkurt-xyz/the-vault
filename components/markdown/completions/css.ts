import { cssCompletionSource } from "@codemirror/lang-css";
import type { CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";

import { mergeResults, textBefore, wordBefore, type CodeCompletion } from "@/components/markdown/completions/shared";
import type { DocumentedVariable } from "@/lib/visuals/variables";

/**
 * CSS completion for code blocks, `<style>` and `style=""` in them, and the
 * snippet editor: each property's own values, and the variables the place
 * provides. Selectors and at-rules come from CodeMirror's CSS package.
 */
export type CssSurface = {
  /** The variables this place defines; none for a plain code sample. */
  variables: readonly DocumentedVariable[];
  /** A variable's colour here, for its swatch. */
  resolve: (name: string) => string | null;
  /** Whether a property is worth offering; everything when left out. */
  allowsProperty?: (name: string, context: CompletionContext) => boolean;
  /** Selectors this place adds to the package's (Vault's classes). */
  selectors?: (context: CompletionContext) => CompletionResult | null;
};

export const plainCss: CssSurface = { variables: [], resolve: () => null };

/** Where the CSS being completed is: a whole stylesheet, or a `style` attribute's value. */
export type CssRange = { from: number; kind: "sheet" | "declarations"; /** Everything that may define a variable. */ text: string };

let valuesModule: Readonly<Record<string, readonly string[]>> | null = null;

async function propertyValues() {
  valuesModule ??= (await import("@/lib/code/completion/css-values.json")).default;
  return valuesModule;
}

/** Offered before the rest when several match: what people write most. */
const commonProperties = new Set(
  "color background display margin padding border border-radius font-size font-weight font-family width height gap flex position fill stroke opacity text-align line-height transition transform".split(" "),
);
const everywhere = ["inherit", "initial", "unset"];
const colorPattern = /^(#|rgba?\(|hsla?\(|hwb\(|oklch\(|oklab\(|lab\(|lch\(|color(-mix)?\(|var\()/i;

export function cssCompletions(context: CompletionContext, surface: CssSurface, range: CssRange) {
  const node = syntaxTree(context.state).resolveInner(context.pos, -1);
  // Text is nobody's to complete, but for an attribute selector's value.
  const inText = /Comment|String/.test(node.name) && node.to >= context.pos && node.from < context.pos;
  if (inText) return node.parent?.name === "AttributeSelector" ? (surface.selectors?.(context) ?? null) : null;

  const before = textBefore(context.state, range.from, context.pos).replace(/\/\*[\s\S]*?(\*\/|$)/g, (comment) => " ".repeat(comment.length));
  const variable = /var\(\s*(-{0,2}[\w-]*)$/.exec(before);
  if (variable) return variableNames(context, surface, range, variable[1]);

  if (range.kind === "declarations" || insideBlock(context.state, context.pos)) {
    const declaration = before.slice(Math.max(before.lastIndexOf("{"), before.lastIndexOf("}"), before.lastIndexOf(";")) + 1);
    const value = /^\s*([\w-]+)\s*:\s*([^]*)$/.exec(declaration);
    if (value) return propertyValue(context, surface, range, value[1].toLowerCase(), value[2]);
    if (/^\s*[\w-]*$/.test(declaration)) return propertyNames(context, surface);
  }

  return selectors(context, surface);
}

/** Whether `pos` is between a rule's braces. */
function insideBlock(state: EditorState, pos: number) {
  for (let node = syntaxTree(state).resolveInner(pos, -1) as ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null; node; node = node.parent) {
    if (node.name === "Styles") return true;
    if (node.name !== "Block") continue;
    const closed = node.lastChild?.name === "}";
    if (pos > node.from && (!closed || pos < node.to)) return true;
  }
  return false;
}

/** Variables the CSS itself defines, with their values. The last definition wins. */
export function definedVariables(text: string) {
  return new Map(Array.from(text.matchAll(/(--[\w-]+)\s*:\s*([^;}"']+)/g), (match) => [match[1], match[2].trim()]));
}

function variableOptions(surface: CssSurface, text: string, typed = ""): { own: CodeCompletion[]; provided: CodeCompletion[] } {
  const known = new Set(surface.variables.map((variable) => variable.name));
  return {
    own: [...definedVariables(text)]
      .filter(([name]) => !known.has(name) && name !== typed)
      .map(([name, value]) => ({
        label: name,
        type: "variable",
        detail: value.slice(0, 40),
        boost: 2,
        swatch: colorPattern.test(value) && !value.includes("var(") ? () => value : undefined,
      })),
    // Kept in the list's order, which is the order to reach for them.
    provided: surface.variables.map((variable, index) => ({
      label: variable.name,
      type: "variable",
      detail: variable.use,
      sortText: String(index).padStart(3, "0"),
      swatch: variable.kind === "color" ? () => surface.resolve(variable.name) : undefined,
    })),
  };
}

function variableNames(context: CompletionContext, surface: CssSurface, range: CssRange, typed: string): CompletionResult | null {
  const { own, provided } = variableOptions(surface, range.text, typed);
  const closed = /^[\w-]*\s*[),]/.test(context.state.sliceDoc(context.pos, context.pos + 60));
  const options = [...own, ...provided].map((option) => ({ ...option, apply: closed ? undefined : `${option.label})` }));
  return options.length > 0 ? { from: context.pos - typed.length, options, validFor: /^-{0,2}[\w-]*$/ } : null;
}

/** The place's colours as whole values: `var(--chart-1)`, then the block's own. */
export function colorValues(surface: CssSurface, text: string): CodeCompletion[] {
  const { own, provided } = variableOptions(surface, text);
  return [...provided, ...own].filter((option) => option.swatch).map((option) => ({ ...option, label: `var(${option.label})` }));
}

async function propertyValue(context: CompletionContext, surface: CssSurface, range: CssRange, property: string, value: string) {
  const word = /[\w#-]*$/.exec(value)?.[0] ?? "";
  // By itself: at the start of the value, or once a word has begun.
  if (!context.explicit && !word && value.trim()) return null;
  if (/^#/.test(word)) return null;
  const keywords = (await propertyValues())[property];
  if (context.aborted) return null;
  const options: CodeCompletion[] = [];

  if (keywords?.includes("<color>")) {
    options.push(...colorValues(surface, range.text), ...["currentColor", "transparent"].map((label) => ({ label, type: "constant" })));
  }
  for (const variable of surface.variables) {
    const fits = (variable.kind === "font" && property === "font-family") || (variable.kind === "size" && property.endsWith("radius"));
    if (fits) options.push({ label: `var(${variable.name})`, type: "variable", detail: variable.use, boost: 1 });
  }
  for (const label of keywords ?? []) if (label !== "<color>") options.push({ label, type: "constant" });
  if (keywords && word) options.push(...everywhere.map((label) => ({ label, type: "constant", boost: -50 })));

  return mergeResults(context, [{ from: context.pos - word.length, options, validFor: /^[\w-]*$/ }]);
}

async function propertyNames(context: CompletionContext, surface: CssSurface): Promise<CompletionResult | null> {
  const typed = wordBefore(context, /[\w-]*$/);
  if (!typed || typed.word.startsWith("--")) return null;
  const properties = Object.keys(await propertyValues());
  if (context.aborted) return null;
  const hasColon = /^[\w-]*\s*:/.test(context.state.sliceDoc(context.pos, context.pos + 60));
  return {
    from: typed.from,
    options: properties
      .filter((name) => surface.allowsProperty?.(name, context) ?? true)
      .map((name) => ({ label: name, type: "property", apply: hasColon ? name : `${name}: `, boost: commonProperties.has(name) ? 5 : 0 })),
    validFor: /^[\w-]*$/,
  };
}

function selectors(context: CompletionContext, surface: CssSurface): CompletionResult | null {
  const own = surface.selectors?.(context);
  if (own) return own;
  // `:`, `@` and `.` open what belongs to them; a tag name waits for two letters.
  if (!wordBefore(context, /[:@][\w-]*$|[\w-]*$/)) return null;
  return cssCompletionSource(context) as CompletionResult | null;
}
