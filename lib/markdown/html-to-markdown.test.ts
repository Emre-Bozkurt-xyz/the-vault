import { describe, expect, it } from "vitest";

import { htmlClipboardToMarkdown } from "./html-to-markdown";

/** What Chrome on Windows puts on the clipboard around a copied selection. */
function clipboard(fragment: string) {
  return `<html>\n<body>\n<!--StartFragment-->${fragment}<!--EndFragment-->\n</body>\n</html>`;
}

function convert(html: string, types: string[] = []) {
  return htmlClipboardToMarkdown(html, types)?.markdown ?? null;
}

describe("htmlClipboardToMarkdown", () => {
  it("converts a web article snippet", () => {
    const html = clipboard(
      `<meta charset="utf-8"><h2 style="color: rgb(0, 0, 0); font-family: Georgia, serif;">Why paste matters</h2>` +
        `<p style="font-weight: 400;">Most notes start   somewhere else: a <strong>blog post</strong>, a <em>spec</em>, ` +
        `or <a href="https://example.com/docs?a=1&amp;b=2">the docs</a>. Run <code>npm test</code> first.</p>` +
        `<ul><li>One</li><li>Two with <b>bold</b></li></ul><hr><blockquote><p>Quoted line.</p></blockquote>`,
    );
    expect(convert(html)).toBe(
      [
        "## Why paste matters",
        "",
        "Most notes start somewhere else: a **blog post**, a *spec*, or [the docs](https://example.com/docs?a=1&b=2). Run `npm test` first.",
        "",
        "- One",
        "- Two with **bold**",
        "",
        "---",
        "",
        "> Quoted line.",
      ].join("\n"),
    );
  });

  it("cleans up Google Docs HTML", () => {
    const html =
      `<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-6f1c2a3b-7fff-1234-5678-abcdef012345">` +
      `<h1 dir="ltr" style="line-height:1.38;margin-top:20pt;margin-bottom:6pt;"><span style="font-size:20pt;font-family:Arial,sans-serif;color:#000000;font-weight:400;font-style:normal;white-space:pre;white-space:pre-wrap;">Project plan</span></h1>` +
      `<p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;"><span style="font-size:11pt;font-family:Arial,sans-serif;font-weight:400;white-space:pre-wrap;">Plain, </span>` +
      `<span style="font-size:11pt;font-family:Arial,sans-serif;font-weight:700;white-space:pre-wrap;">bold</span>` +
      `<span style="font-size:11pt;font-family:Arial,sans-serif;font-weight:700;white-space:pre-wrap;"> still bold</span>` +
      `<span style="font-size:11pt;font-family:Arial,sans-serif;font-weight:400;white-space:pre-wrap;"> and </span>` +
      `<span style="font-size:11pt;font-family:Arial,sans-serif;font-weight:400;font-style:italic;white-space:pre-wrap;">italic</span>` +
      `<span style="font-size:11pt;font-family:Arial,sans-serif;font-weight:400;white-space:pre-wrap;"> and </span>` +
      `<span style="font-size:11pt;text-decoration:line-through;white-space:pre-wrap;">gone</span>` +
      `<span style="font-size:11pt;white-space:pre-wrap;">.</span></p><br>` +
      `<ul style="margin-top:0;margin-bottom:0;padding-inline-start:48px;">` +
      `<li dir="ltr" style="list-style-type:disc;font-size:11pt;" aria-level="1"><p dir="ltr" role="presentation"><span style="font-size:11pt;font-weight:400;">First</span></p></li>` +
      `<ul style="margin-top:0;margin-bottom:0;"><li dir="ltr" style="list-style-type:circle;" aria-level="2"><p dir="ltr" role="presentation"><span style="font-weight:400;">Nested</span></p></li></ul>` +
      `<li dir="ltr" style="list-style-type:disc;" aria-level="1"><p dir="ltr" role="presentation"><a href="https://www.google.com/url?q=https://example.org/page&amp;sa=D&amp;source=editors" style="text-decoration:none;"><span style="color:#1155cc;text-decoration:underline;font-weight:400;">A link</span></a></p></li>` +
      `</ul></b><br class="Apple-interchange-newline">`;
    expect(convert(html)).toBe(
      [
        "# Project plan",
        "",
        "Plain, **bold still bold** and *italic* and ~~gone~~.",
        "",
        "- First",
        "  - Nested",
        "- [A link](https://example.org/page)",
      ].join("\n"),
    );
  });

  it("cleans up Word HTML", () => {
    const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">
<head><meta name=Generator content="Microsoft Word 15"><style><!-- p.MsoNormal {margin:0in;} --></style>
<!--[if gte mso 9]><xml><o:OfficeDocumentSettings></o:OfficeDocumentSettings></xml><![endif]--></head>
<body lang=EN-US style='tab-interval:.5in'>
<!--StartFragment-->
<h1>Quarterly <span style='mso-spacerun:yes'>&nbsp;</span>report<o:p></o:p></h1>
<p class=MsoNormal><b><span style='mso-bidi-font-weight:normal'>Revenue</span></b> grew in <i>every</i> region.<o:p></o:p></p>
<p class=MsoNormal><o:p>&nbsp;</o:p></p>
<p class=MsoListParagraphCxSpFirst style='text-indent:-.25in;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; </span></span></span><![endif]>North<o:p></o:p></p>
<p class=MsoListParagraphCxSpMiddle style='margin-left:1.0in;mso-list:l0 level2 lfo1'><![if !supportLists]><span style='font-family:"Courier New"'><span style='mso-list:Ignore'>o<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span></span><![endif]>Coastal<o:p></o:p></p>
<p class=MsoListParagraphCxSpLast style='mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp; </span></span></span><![endif]>South<o:p></o:p></p>
<p class=MsoListParagraphCxSpFirst style='mso-list:l1 level1 lfo2'><![if !supportLists]><span><span style='mso-list:Ignore'>1.<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span></span><![endif]>Hire<o:p></o:p></p>
<p class=MsoListParagraphCxSpLast style='mso-list:l1 level1 lfo2'><![if !supportLists]><span><span style='mso-list:Ignore'>2.<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span></span><![endif]>Ship<o:p></o:p></p>
<!--EndFragment-->
</body></html>`;
    expect(convert(html)).toBe(
      [
        "# Quarterly report",
        "",
        "**Revenue** grew in *every* region.",
        "",
        "- North",
        "  - Coastal",
        "- South",
        "",
        "1. Hire",
        "2. Ship",
      ].join("\n"),
    );
  });

  it("nests lists, keeps ordered starts and task checkboxes", () => {
    const html = clipboard(
      `<ol start="3"><li>Third<ol><li>Inner <em>a</em></li><li>Inner b<ul><li>Deep</li></ul></li></ol></li><li>Fourth</li></ol>` +
        `<ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" disabled> Todo</li>` +
        `<li class="task-list-item"><input type="checkbox" checked disabled> Done</li></ul>`,
    );
    expect(convert(html)).toBe(
      [
        "3. Third",
        "   1. Inner *a*",
        "   2. Inner b",
        "      - Deep",
        "4. Fourth",
        "",
        "- [ ] Todo",
        "- [x] Done",
      ].join("\n"),
    );
  });

  it("converts a table to GFM", () => {
    const html = clipboard(
      `<table><thead><tr><th>Name</th><th align="right">Price</th><th style="text-align: center">Note</th></tr></thead>` +
        `<tbody><tr><td><b>Apple</b></td><td>$1</td><td>red | green</td></tr>` +
        `<tr><td colspan="2"><p>Two</p><p>paragraphs</p></td><td>a<br>b</td></tr></tbody></table>`,
    );
    expect(convert(html)).toBe(
      [
        "| Name | Price | Note |",
        "| --- | ---: | :---: |",
        "| **Apple** | $1 | red \\| green |",
        "| Two paragraphs |   | a b |",
      ].join("\n"),
    );
  });

  it("keeps code blocks with their language", () => {
    const html = clipboard(
      `<p>Install:</p><div class="highlight highlight-source-shell"><pre>npm install
npm run dev</pre></div>` +
        `<pre><code class="language-ts">const a = 1;\n\nconsole.log(\`\${a}\`);\n</code></pre>` +
        `<pre class="brush: js notranslate"><code>x()</code></pre>`,
    );
    expect(convert(html)).toBe(
      [
        "Install:",
        "",
        "```shell",
        "npm install",
        "npm run dev",
        "```",
        "",
        "```ts",
        "const a = 1;",
        "",
        "console.log(`${a}`);",
        "```",
        "",
        "```js",
        "x()",
        "```",
      ].join("\n"),
    );
  });

  it("keeps http(s) links and images, drops data:/blob: images and relative links", () => {
    const html = clipboard(
      `<p>See <a href="https://example.com/a_(b)">this page</a> and <a href="/relative">that one</a>.</p>` +
        `<p><img src="https://example.com/cat.png" alt="A  cat"> <img src="data:image/png;base64,AAAA" alt="inline">` +
        `<img src="blob:https://example.com/123" alt="blob"></p>` +
        `<p><a href="https://example.com"><img src="https://example.com/logo.svg" alt="Logo"></a>` +
        ` mail <a href="mailto:me@example.com">me@example.com</a> or visit <a href="https://example.com/x">https://example.com/x</a></p>`,
    );
    expect(convert(html)).toBe(
      [
        "See [this page](<https://example.com/a_(b)>) and that one.",
        "",
        "![A cat](https://example.com/cat.png)",
        "",
        "[![Logo](https://example.com/logo.svg)](https://example.com) mail me@example.com or visit https://example.com/x",
      ].join("\n"),
    );
  });

  it("drops unsafe links but keeps their text", () => {
    const html = clipboard(
      `<p><a href="javascript:alert(1)">click</a> <a href="java&#10;script:alert(1)">me</a> ` +
        `<a href="vbscript:x">now</a> <a href="data:text/html,<b>x</b>">ok</a> <strong>safe</strong></p>` +
        `<script>alert(1)</script><style>p{color:red}</style><img src="javascript:alert(1)" onerror="alert(1)">`,
    );
    const markdown = convert(html);
    expect(markdown).toBe("click me now ok **safe**");
    expect(markdown).not.toMatch(/script|alert|onerror/);
  });

  it("leaves plain-text-equivalent HTML to the plain-text paste", () => {
    expect(convert(clipboard(`<span style="color: rgb(0,0,0); font-family: Arial;">Just some text</span>`))).toBeNull();
    expect(convert(clipboard(`<p>One</p><p>Two<br>lines</p>`))).toBeNull();
    expect(convert(clipboard(`<div><div>Wrapped</div></div>`))).toBeNull();
    // A link that is its own address adds nothing either.
    expect(convert(clipboard(`<a href="https://example.com">https://example.com</a>`))).toBeNull();
    expect(convert("")).toBeNull();
    expect(convert(clipboard(`<p>   </p>`))).toBeNull();
  });

  it("leaves code editor clipboards to the plain-text paste", () => {
    const vscode =
      `<meta charset='utf-8'><div style="color: #cccccc;background-color: #1f1f1f;font-family: Consolas, 'Courier New', monospace;font-weight: normal;font-size: 14px;line-height: 19px;white-space: pre;">` +
      `<div><span style="color: #569cd6;">const</span><span style="color: #cccccc;"> </span><span style="color: #4fc1ff;">x</span><span style="color: #cccccc;"> = </span><span style="color: #b5cea8;">1</span>;</div>` +
      `<div><span style="color: #6a9955;">// *not* markdown</span></div></div>`;
    expect(convert(vscode, ["text/plain", "text/html", "vscode-editor-data"])).toBeNull();
    // The same HTML without VS Code's marker is still all monospace.
    expect(convert(vscode, ["text/plain", "text/html"])).toBeNull();
    // A code block copied alone from a web page.
    expect(convert(clipboard(`<pre><code class="language-js">let a = *b*;</code></pre>`))).toBeNull();
    // CodeMirror's DOM (Vault's own editor, if a browser copy ever escapes it).
    expect(
      convert(clipboard(`<div class="cm-line"># Heading</div><div class="cm-line"><strong>x</strong></div>`)),
    ).toBeNull();
  });

  it("does not take monospace text inside prose for a code editor", () => {
    expect(convert(clipboard(`<p>Run <code>make</code> then <span style="font-family: Menlo">ls</span>.</p>`))).toBe(
      "Run `make` then ls.",
    );
  });

  it("escapes only what would become Markdown", () => {
    const html = clipboard(
      `<p><b>Note:</b> snake_case, 2 * 3, [1], C# and a_b_c stay; *stars*, _under_, \`tick\`, &lt;div&gt; and costs $5 or $6 don't.</p>` +
        `<p>1. not a list</p><p># not a heading</p><p>- not a bullet</p>`,
    );
    expect(convert(html)).toBe(
      [
        "**Note:** snake_case, 2 * 3, [1], C# and a_b_c stay; \\*stars\\*, \\_under\\_, \\`tick\\`, \\<div> and costs \\$5 or \\$6 don't.",
        "",
        "1\\. not a list",
        "",
        "\\# not a heading",
        "",
        "\\- not a bullet",
      ].join("\n"),
    );
  });

  it("leaves bare URLs in text unescaped", () => {
    expect(convert(clipboard(`<p><em>See</em> https://example.com/_a_*b* or www.example.com/x_y_</p>`))).toBe(
      "*See* https://example.com/_a_*b* or www.example.com/x_y_",
    );
  });

  it("moves spaces outside emphasis and splits paragraphs at double breaks", () => {
    const html = clipboard(`<p>Hello<strong> bold </strong>world<br><br>Second<br>line</p>`);
    expect(convert(html)).toBe("Hello **bold** world\n\nSecond\\\nline");
  });

  it("reports whether the result is inline or block, and whether it has text", () => {
    expect(htmlClipboardToMarkdown(clipboard(`a <b>b</b>`))).toEqual({ markdown: "a **b**", block: false, hasText: true });
    expect(htmlClipboardToMarkdown(clipboard(`<h2>T</h2>`))?.block).toBe(true);
    expect(htmlClipboardToMarkdown(clipboard(`<img src="https://example.com/x.png" alt="x">`))).toEqual({
      markdown: "![x](https://example.com/x.png)",
      block: false,
      hasText: false,
    });
  });

  it("drops hidden content and headings' redundant bold", () => {
    expect(
      convert(clipboard(`<h3><strong>Title</strong></h3><p style="display:none">secret</p><div hidden>also</div><p><i>shown</i></p>`)),
    ).toBe("### Title\n\n*shown*");
  });
});
