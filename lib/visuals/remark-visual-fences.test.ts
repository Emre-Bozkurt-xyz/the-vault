import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { describe, expect, it } from "vitest";

import { rehypeSanitizeContent, safeHtmlSchema } from "@/lib/markdown/sanitize";
import { remarkVisualFences } from "./remark-visual-fences";

/** The part of `MarkdownDocument`'s pipeline the mark has to survive. */
async function render(markdown: string) {
  const file = await unified()
    .use(remarkParse)
    .use(remarkVisualFences)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)
    .use(rehypeSanitize, safeHtmlSchema)
    .use(rehypeSanitizeContent)
    .use(rehypeStringify)
    .process(markdown);
  return String(file);
}

describe("remarkVisualFences", () => {
  it("marks the fences to draw, at any depth, and keeps their source as text", async () => {
    const html = await render('```svg\n<svg onload="x()"></svg>\n```\n\n- item\n\n  ```html render\n  <b>hi</b>\n  ```\n');
    expect(html).toContain('data-visual="svg"');
    expect(html).toContain('data-visual="html"');
    expect(html).not.toMatch(/<svg|<b>/);
  });

  it("leaves a plain html fence a code block", async () => {
    expect(await render("```html\n<b>hi</b>\n```")).not.toContain("data-visual");
  });

  it("lets raw HTML carry only the two known kinds", async () => {
    expect(await render('<pre><code data-visual="script">x</code></pre>')).not.toContain("data-visual");
  });
});
