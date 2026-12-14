import { htmlCompletionSource, htmlCompletionSourceWith } from "@codemirror/lang-html";
import type { CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";

import { colorValues, cssCompletions, type CssSurface } from "@/components/markdown/completions/css";
import { mergeResults, textBefore, type CodeCompletion } from "@/components/markdown/completions/shared";
import { svgAttributeValues, svgCommonAttributes, svgElements } from "@/lib/code/completion/svg";

/** What a block of markup is: where it starts, its text, and the variables it can use. */
export type MarkupBlock = { from: number; text: string; kind: "svg" | "html"; css: CssSurface };

const svgSource = htmlCompletionSourceWith({
  extraTags: Object.fromEntries(
    Object.entries(svgElements).map(([name, element]) => [
      name,
      {
        children: [...element.children],
        globalAttrs: false,
        attrs: Object.fromEntries([...element.attributes, ...svgCommonAttributes].map((attribute) => [attribute, null])),
      },
    ]),
  ),
});
const htmlSource = htmlCompletionSourceWith({
  extraTags: { svg: { children: Object.keys(svgElements), attrs: Object.fromEntries(svgElements.svg.attributes.map((name) => [name, null])) } },
});

/** Tags, attributes and their values in an `svg` or `html` block. */
export function markupCompletions(context: CompletionContext, block: MarkupBlock) {
  const before = textBefore(context.state, block.from, context.pos);
  const tag = before.slice(before.lastIndexOf("<"));
  const attribute = before.includes("<") ? /^<[\w:-]+[^>]*?\s([\w:-]+)\s*=\s*(["'])([^"']*)$/.exec(tag) : null;
  const inSvg = block.kind === "svg" || insideSvg(context);

  if (attribute) {
    const [, name, quote, value] = attribute;
    if (name.toLowerCase() === "style") {
      return cssCompletions(context, block.css, { from: context.pos - value.length, kind: "declarations", text: block.text });
    }
    return attributeValues(context, block, inSvg, name, quote, value);
  }

  // After `<` at once; an attribute once its first letter is typed.
  if (!context.explicit && !/<\/?[\w:-]*$/.test(before) && !/\s[\w:-]+$/.test(before)) return null;
  const result = (inSvg ? svgSource : htmlSource)(context) as CompletionResult | null;
  if (!result || !inSvg) return result;

  // The package adds HTML's tags to the list wherever the parent isn't known.
  const inTag = /^<[\w:-]+\s[^>]*$/.test(tag);
  const options = inTag
    ? result.options
    : result.options.filter((option) => option.label.includes("/") || option.label.replace("<", "") in svgElements);
  return { ...result, options };
}

function insideSvg(context: CompletionContext) {
  for (let node = syntaxTree(context.state).resolveInner(context.pos, -1).parent; node; node = node.parent) {
    if (node.name !== "Element") continue;
    const tag = node.firstChild?.getChild("TagName");
    const name = tag ? context.state.sliceDoc(tag.from, tag.to).toLowerCase() : "";
    if (name === "foreignobject") return false;
    // In `<svg` itself the tag and its attributes are SVG's too.
    if (name === "svg") return true;
  }
  return false;
}

async function attributeValues(
  context: CompletionContext,
  block: MarkupBlock,
  inSvg: boolean,
  name: string,
  quote: string,
  value: string,
): Promise<CompletionResult | null> {
  const options: CodeCompletion[] = [];

  if (name === "class") {
    const word = /\S*$/.exec(value)![0];
    const classes = new Set(Array.from(block.text.matchAll(/\.(-?[_a-zA-Z][\w-]*)(?=[^{}]*\{)/g), (match) => match[1]));
    return mergeResults(context, [
      { from: context.pos - word.length, options: [...classes].map((label) => ({ label, type: "class" })), validFor: /^[\w-]*$/ },
    ]);
  }

  const ids = Array.from(block.text.matchAll(/<(\w+)[^>]*?\sid\s*=\s*["']([^"']+)["']/g), (match) => ({ tag: match[1], id: match[2] }));
  if (name === "href" || name === "xlink:href") {
    if (value && !value.startsWith("#")) return null;
    options.push(...ids.map(({ tag, id }) => ({ label: `#${id}`, type: "constant", detail: tag })));
  } else if (inSvg) {
    const keywords = svgAttributeValues[name] ?? (svgCommonAttributes.includes(name) || /-/.test(name) ? (await cssKeywords(name)) : []);
    if (context.aborted) return null;
    if (keywords.includes("<color>")) {
      options.push(
        ...colorValues(block.css, block.text),
        ...ids.filter(({ tag }) => /gradient|pattern/i.test(tag)).map(({ tag, id }) => ({ label: `url(#${id})`, type: "constant", detail: tag })),
        { label: "currentColor", type: "constant" },
      );
    } else if (/^(clip-path|mask|filter|marker-)/.test(name)) {
      const wanted = name.startsWith("marker") ? "marker" : name === "clip-path" ? "clipPath" : name;
      options.push(...ids.filter(({ tag }) => tag === wanted).map(({ id }) => ({ label: `url(#${id})`, type: "constant" })));
    }
    options.push(...keywords.filter((label) => label !== "<color>" && !label.startsWith("context-")).map((label) => ({ label, type: "constant" })));
  } else {
    return htmlCompletionSource(context) as CompletionResult | null;
  }

  // The whole value is replaced, and its closing quote added if it has none.
  const closed = context.state.sliceDoc(context.pos, context.pos + 1) === quote;
  return mergeResults(context, [
    {
      from: context.pos - value.length,
      options: options.map((option) => (closed ? option : { ...option, apply: `${option.label}${quote}` })),
      validFor: /^[^"'<>]*$/,
    },
  ]);
}

async function cssKeywords(name: string): Promise<readonly string[]> {
  const values: Readonly<Record<string, readonly string[]>> = (await import("@/lib/code/completion/css-values.json")).default;
  return values[name] ?? [];
}
