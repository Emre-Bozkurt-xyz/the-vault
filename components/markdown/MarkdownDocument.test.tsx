import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server.node";
import { describe, expect, it, vi } from "vitest";

// Isolate lazy extension hosts; the real Markdown, task and sanitizer pipeline
// stays in this test, without loading server action modules through a block.
vi.mock("@/components/extensions/ExtensionBlockHost", () => ({ ExtensionBlockHost: () => null }));
vi.mock("@/components/extensions/ExtensionDocumentHost", () => ({
  ExtensionDocumentProvider: ({ children }: { children: ReactNode }) => children,
  ExtensionInlineHost: () => null,
}));
vi.mock("@/components/extensions/ExtensionLinkHost", () => ({
  ExtensionLinkHost: ({ children }: { children: ReactNode }) => children,
}));

import { MarkdownDocument } from "./MarkdownDocument";

function boxes(markdown: string, editable = true) {
  const html = renderToStaticMarkup(<MarkdownDocument markdown={markdown} onTaskToggle={editable ? () => {} : undefined} />);
  return [...html.matchAll(/<input\b[^>]*>/g)].map((match) => match[0]);
}

describe("Read-mode checkboxes", () => {
  it("enables duplicate tasks across frontmatter, extension blocks and embeds", () => {
    const inputs = boxes("---\ntitle: tasks\n---\n- [ ] Repeat\n\n:::tasks{}\n\n![[Other]]\n\n- [ ] Repeat");
    expect(inputs).toHaveLength(2);
    expect(inputs.every((input) => !input.includes("disabled"))).toBe(true);
  });

  it("enables tight, loose and nested task lists", () => {
    const inputs = boxes("- [ ] Parent\n\n  A note.\n\n  - [ ] Child\n\n- [ ] Sibling");
    expect(inputs).toHaveLength(3);
    expect(inputs.every((input) => !input.includes("disabled"))).toBe(true);
  });

  it("keeps same-document region tasks editable", () => {
    const inputs = boxes('- [ ] Repeat\n\n<!-- vault-region id="work" title="Work" -->\n\n- [ ] Repeat\n\n<!-- /vault-region -->');
    expect(inputs).toHaveLength(2);
    expect(inputs.every((input) => !input.includes("disabled"))).toBe(true);
  });

  it("keeps tasks after an asset group visible and editable", () => {
    const asset = "![[asset:11111111-1111-1111-1111-111111111111|Picture]]";
    const inputs = boxes(`:::assets\r\n${asset}\r\n:::\r\n\r\n- [ ] Repeat\r\n- [ ] Inspect ${asset}\r\n- [ ] Repeat`);
    expect(inputs).toHaveLength(3);
    expect(inputs.every((input) => !input.includes("disabled"))).toBe(true);
  });

  it("keeps reader checkboxes disabled", () => {
    expect(boxes("- [ ] Task", false)[0]).toContain("disabled");
  });

  it("does not grant the outer document's edit callback to an embedded document", () => {
    const html = renderToStaticMarkup(<MarkdownDocument
      markdown={"- [ ] Root\n\n![[Other]]"}
      onTaskToggle={() => {}}
      wikiLinks={{ "title:other": { status: "resolved", documentId: "other", embedMarkdown: "- [ ] Embedded" } }}
    />);
    const inputs = [...html.matchAll(/<input\b[^>]*>/g)].map((match) => match[0]);
    expect(inputs).toHaveLength(2);
    expect(inputs[0]).not.toContain("disabled");
    expect(inputs[1]).toContain("disabled");
  });
});


it("renders priority badges in the real Read pipeline with Tasks disabled", () => {
  const html = renderToStaticMarkup(<MarkdownDocument markdown="- [ ] Ship :priority[high]\n- [ ] Later :priority[low]" />);
  expect(html).toContain('data-priority="high"');
  expect(html).toContain('data-priority="low"');
  expect(html).toContain("High priority");
  expect(html).not.toContain(":priority[");
});


it("renders recurrence in Read mode when the Tasks extension is disabled", () => {
  const html = renderToStaticMarkup(<MarkdownDocument markdown="- [ ] A :repeat[weekly]" />);
  expect(html).toContain("vault-md-task-repeat");
  expect(html).toContain("weekly");
  expect(html).not.toContain(":repeat[");
});

describe("tables", () => {
  it("keeps each column's alignment", () => {
    const html = renderToStaticMarkup(
      <MarkdownDocument markdown={"| L | C | R |\n| :-- | :-: | --: |\n| a | b | c |"} />,
    );
    expect(html).toMatch(/<th class="vault-md-th" style="text-align:left">L<\/th>/);
    expect(html).toMatch(/<td class="vault-md-td" style="text-align:center">b<\/td>/);
    expect(html).toMatch(/<td class="vault-md-td" style="text-align:right">c<\/td>/);
  });
});

describe("disabled links", () => {
  const wikiLinks = {
    "title:trip": { status: "resolved" as const, source: "document" as const, documentId: "d1", label: "Trip", href: "/docs/d1" },
  };

  it("still say where they point, for the Live editor to follow", () => {
    const html = renderToStaticMarkup(
      <MarkdownDocument
        disableLinks
        wikiLinks={wikiLinks}
        markdown={"| A | B |\n| - | - |\n| [[Trip|the trip]] | [site](https://example.com/a) |\n\n[[Nowhere yet]] [bad](javascript:alert(1))"}
      />,
    );
    expect(html).not.toContain("<a ");
    expect(html).toContain('<span class="vault-md-link" data-href="/docs/d1">the trip</span>');
    expect(html).toContain('<span class="vault-md-link" data-href="https://example.com/a">site</span>');
    expect(html).toContain('data-wiki-target="Nowhere yet"');
    expect(html).not.toContain("javascript:");
  });
});

describe("drawn fences in a static render (Den's snapshot, no JavaScript)", () => {
  it("are readable source, never markup of their own", () => {
    const html = renderToStaticMarkup(<MarkdownDocument markdown={'```svg\n<svg viewBox="0 0 2 1" onload="x()"></svg>\n```\n\n```html render\n<b>hi</b>\n```'} />);
    expect(html.match(/data-visual-state="pending"/g)).toHaveLength(2);
    expect(html).toContain("&lt;svg viewBox=&quot;0 0 2 1&quot; onload=&quot;x()&quot;&gt;");
    expect(html).toContain("&lt;b&gt;hi&lt;/b&gt;");
    expect(html).not.toMatch(/<iframe|<svg|<b>/);
  });

  it("leave a plain html fence a code block", () => {
    const html = renderToStaticMarkup(<MarkdownDocument markdown={"```html\n<b>hi</b>\n```"} />);
    expect(html).toContain("vault-md-code-block");
    expect(html).not.toContain("data-visual");
  });
});
