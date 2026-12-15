import type { FrameLocator, Page } from "@playwright/test";

import { acceptCompletion, editorText, expect, openDoc, selectedText, setCaret, sql, stableBox, test } from "./support/fixtures";

/**
 * Drawn `svg` and `html render` fences (docs/36_RENDERED_VISUALS_PLAN.md): they
 * draw in Read, in Live and on a public page, follow the theme and their
 * content's height, and nothing in them can run or load.
 */

const fence = (info: string, body: string) => `\`\`\`${info}\n${body}\n\`\`\``;
const CIRCLE = '<svg viewBox="0 0 200 100"><title>One circle</title><circle id="dot" cx="50" cy="50" r="40" fill="var(--chart-1)"/></svg>';
const CARD = '<style>.card{border:1px solid var(--border);height:180px}</style>\n<div class="card">Total <b>42</b></div>';

async function setMode(page: Page, mode: "Read" | "Live" | "Source") {
  // The switch fans its buttons out on hover.
  await page.locator(".vault-editor-mode-switch").hover();
  await page.locator(".vault-editor-mode-switch button", { hasText: mode }).click();
  await expect(page.locator(".vault-editor-mode-switch button[aria-pressed=true]")).toHaveText(mode);
}

async function publish(id: string) {
  const slug = `e2e-visual-${id}`;
  await sql`update documents set visibility = 'public', public_slug = ${slug} where id = ${id}`;
  return `/public/${slug}`;
}

const drawn = (page: Page) => page.locator('[data-visual-state="drawn"]');
const frameOf = (page: Page, index = 0): FrameLocator => drawn(page).nth(index).frameLocator("iframe");

test("a public page draws svg and html, sized and themed", async ({ browser, baseURL, seedDoc }) => {
  const path = await publish(
    await seedDoc("Visuals", ["# Visuals", fence("svg", CIRCLE), fence("html render", CARD), fence("html", "<b>a sample</b>"), "End."].join("\n\n")),
  );
  // Signed out: no session and no extension of ours on the page.
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await page.goto(path);

  await expect(drawn(page)).toHaveCount(2);
  await expect(page.getByTitle("One circle")).toBeVisible();
  await expect(frameOf(page, 1).locator(".card")).toHaveText("Total 42");
  await expect(page.locator(".vault-md-code-block")).toContainText("<b>a sample</b>");

  const svgBox = await stableBox(drawn(page).nth(0).locator("iframe"));
  expect(svgBox.height / svgBox.width).toBeCloseTo(0.5, 1);
  await expect.poll(async () => (await drawn(page).nth(1).locator("iframe").boundingBox())!.height).toBe(180);

  const fill = () => frameOf(page).locator("#dot").evaluate((dot) => getComputedStyle(dot).fill);
  const before = await fill();
  const dark = await page.evaluate(() => document.documentElement.classList.toggle("dark"));
  await expect.poll(fill).toBe(dark ? "rgb(51, 140, 237)" : "rgb(37, 125, 224)");
  expect(await fill()).not.toBe(before);
  // A frame whose colour scheme differs from the page's is painted opaque.
  const scheme = () => getComputedStyle(document.documentElement).colorScheme;
  expect(await frameOf(page).locator("html").evaluate(scheme)).toBe(await page.evaluate(scheme));
  await context.close();
});

test("nothing in a visual runs or loads", async ({ page, seedDoc }) => {
  const asked: string[] = [];
  await page.route(/visual-probe/, (route) => {
    asked.push(route.request().url());
    return route.abort();
  });
  const probe = (name: string) => `/visual-probe/${name}`;
  const hostile = `<style>@import "${probe("import")}"; .a{background:url(${probe("bg")})}</style>
<script>top.ran='script'</script><script href="${probe("script")}"></script>
<rect id="box" width="40" height="40" onclick="top.ran='click'"/><image href="${probe("image")}" onerror="top.ran='image'"/>
<use href="${probe("use")}#x"/><animate href="#box" attributeName="onclick" to="top.ran='animate'"/><set href="#box" attributeName="onclick" to="top.ran='set'"/>
<foreignObject width="90" height="90"><div xmlns="http://www.w3.org/1999/xhtml" class="a" style="background:url(${probe("inline")})">
<img src="${probe("img")}" onerror="top.ran='img'"/><iframe src="${probe("iframe")}"></iframe><iframe srcdoc="&lt;script&gt;top.ran='srcdoc'&lt;/script&gt;"></iframe>
<object data="${probe("object")}"></object><video src="${probe("video")}" poster="${probe("poster")}"></video><form action="${probe("form")}"><input autofocus onfocus="top.ran='focus'"/></form>
<a id="js" href="javascript:top.ran='link'">x</a><a id="hash" href="#box">y</a><a id="out" href="https://example.com/a">z</a></div></foreignObject>`;
  const id = await seedDoc("Hostile visual", [fence("svg", `<svg viewBox="0 0 100 100" onload="top.ran='load'">${hostile}</svg>`), "End."].join("\n\n"));
  await openDoc(page, id);
  await setMode(page, "Read");

  const inside = frameOf(page);
  await expect(inside.locator("#box")).toBeVisible();
  await expect(page.locator(".vault-md-visual-note")).toBeVisible();
  await expect(inside.locator("script, iframe, object, video, animate, set, [onclick], [onerror], [onload], [autofocus]")).toHaveCount(0);
  await expect(inside.locator("#js, #hash")).toHaveCount(2);
  await expect(inside.locator("#js[href], #hash[href]")).toHaveCount(0);
  await expect(inside.locator("#out")).toHaveAttribute("target", "_blank");
  await inside.locator("#box").click({ force: true });
  await page.waitForTimeout(500);
  expect(asked).toEqual([]);
  expect(await page.evaluate(() => (window as { ran?: string }).ran)).toBeUndefined();

  // The browser, not the cleaning above, is what stops script: put some in directly.
  const ran = await drawn(page).locator("iframe").evaluate(async (frame: HTMLIFrameElement) => {
    const inner = frame.contentDocument!;
    const script = inner.createElement("script");
    script.textContent = "top.ran = 'forced'";
    const image = inner.createElement("div");
    image.innerHTML = "<img src='/visual-probe/forced' onerror=\"top.ran='forced image'\">";
    inner.body.append(script, image);
    await new Promise((resolve) => setTimeout(resolve, 500));
    return { ran: (window as { ran?: string }).ran, sandbox: frame.getAttribute("sandbox") };
  });
  expect(ran.ran).toBeUndefined();
  expect(ran.sandbox).not.toContain("allow-scripts");
  expect(asked).toEqual([]);
});

test.describe("html with a script", () => {
  const COUNTER = '<button id="b">0</button><script>b.onclick = () => { b.textContent = Number(b.textContent) + 1 }</script>';
  const running = (page: Page) => page.locator('[data-visual-state="running"]');
  const waiting = (page: Page) => page.locator('[data-visual-state="waiting"]');

  test("runs by itself in the reader's own document, in Read and in Live", async ({ page, seedDoc }) => {
    const id = await seedDoc("Own script", ["Above.", fence("html render", COUNTER), "End."].join("\n\n"));
    await openDoc(page, id);
    const button = running(page).frameLocator("iframe").locator("#b");
    await button.click();
    await button.click();
    await expect(button).toHaveText("2");
    // Its clicks are its own, so the source has a button.
    await running(page).hover();
    await page.getByRole("button", { name: "Edit source" }).click();
    await expect(page.locator(".cm-content")).toContainText("```html render");
    await setMode(page, "Read");
    await running(page).frameLocator("iframe").locator("#b").click();
    await expect(running(page).frameLocator("iframe").locator("#b")).toHaveText("1");
  });

  test("asks first on a public page, and inside an embedded document", async ({ browser, baseURL, page, seedDoc }) => {
    const inner = await seedDoc("Scripted inner", fence("html render", COUNTER));
    const path = await publish(inner);
    const context = await browser.newContext({ baseURL });
    const visitor = await context.newPage();
    await visitor.goto(path);
    await expect(waiting(visitor)).toContainText("runs a script");
    await expect(visitor.locator('iframe[src^="/visual-frame"]')).toHaveCount(0);
    await visitor.getByRole("button", { name: "Run" }).click();
    await running(visitor).frameLocator("iframe").locator("#b").click();
    await expect(running(visitor).frameLocator("iframe").locator("#b")).toHaveText("1");
    await context.close();

    const outer = await seedDoc("Scripted outer", `![[doc:${inner}]]\n\nEnd.`);
    await openDoc(page, outer);
    await setMode(page, "Read");
    await expect(waiting(page)).toHaveCount(1);
    await expect(running(page)).toHaveCount(0);
  });

  test("reaches nothing outside its frame", async ({ page, context, seedDoc }) => {
    const asked: string[] = [];
    await context.route(/visual-probe/, (route) => {
      asked.push(route.request().url());
      return route.abort();
    });
    const probe = `<p id="r">running</p><script>
const out = { origin: String(self.origin) };
const attempt = (name, run) => { try { out[name] = String(run()) } catch (error) { out[name] = "blocked" } };
attempt("cookie", () => document.cookie); attempt("page", () => parent.document.title); attempt("storage", () => localStorage.length);
attempt("top", () => { top.location = "/visual-probe/top"; return "moved" }); attempt("popup", () => window.open("/visual-probe/popup"));
attempt("ready", () => parent.postMessage({ vault: "size", content: "x" }, "*"));
fetch("/visual-probe/fetch", { credentials: "include" }).then(() => out.fetch = "sent", () => out.fetch = "blocked");
new Image().src = "/visual-probe/image"; navigator.sendBeacon?.("/visual-probe/beacon", "x");
const outside = document.createElement("script"); outside.src = "/visual-probe/script"; document.head.append(outside);
setTimeout(() => { r.textContent = JSON.stringify(out) }, 600);
setTimeout(() => { location.href = "https://example.com/visual-probe/navigate?d=1" }, 2500);
</script>`;
    const id = await seedDoc("Probing script", [fence("html render", probe), "End."].join("\n\n"));
    await openDoc(page, id);
    const report = running(page).frameLocator("iframe").locator("#r");
    await expect(report).toContainText("origin");
    expect(JSON.parse((await report.textContent())!)).toMatchObject({
      origin: "null",
      cookie: "blocked",
      page: "blocked",
      storage: "blocked",
      top: "blocked",
      // No window, or in Firefox an error.
      popup: expect.stringMatching(/^(null|blocked)$/),
      fetch: "blocked",
    });
    await page.waitForTimeout(2500);
    expect(asked).toEqual([]);
    expect(page.url()).toContain(`/docs/${id}`);
  });

  test("is a stranger to Vault even if it opens Vault in its own frame", async ({ page, seedDoc }) => {
    // `frame-src` has to allow this site, so this navigation goes through.
    const id = await seedDoc("Navigating script", [fence("html render", '<p>go</p><script>location.href = "/workspace?visual-probe"</script>'), "End."].join("\n\n"));
    const request = page.waitForRequest(/workspace\?visual-probe/);
    await openDoc(page, id);
    // WebKit sends the session along; Chromium and Firefox don't.
    const { cookie } = await (await request).allHeaders();
    if (page.context().browser()?.browserType().name() !== "webkit") expect(cookie).toBeUndefined();
    // Either way the page refuses to be framed, so the visual never shows Vault.
    await page.waitForTimeout(1500);
    const frames = page.frames().filter((frame) => frame !== page.mainFrame());
    for (const frame of frames) expect(await frame.locator("text=/Sign in to Vault|Your documents/i").count().catch(() => 0)).toBe(0);
  });
});

test.describe("mermaid", () => {
  const FLOW = "flowchart LR\n  A[Start here] --> B{Ready?}\n  B -->|yes| C[Go]";

  test("draws for a signed-out reader, and only the isolated frame loads Mermaid", async ({ browser, baseURL, seedDoc }) => {
    const path = await publish(await seedDoc("Diagram", [fence("mermaid", FLOW), fence("mermaid", "flowchart LR\n  A -->"), "End."].join("\n\n")));
    const context = await browser.newContext({ baseURL });
    const page = await context.newPage();
    // Labels are measured in the isolated frame, so Vault's fonts must load there.
    const blocked: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error" && /font|CORS|Content Security Policy/i.test(message.text()) && !/report-only/i.test(message.text())) blocked.push(message.text());
    });
    await page.goto(path);
    await expect(frameOf(page).getByText("Start here")).toBeVisible();
    expect(blocked).toEqual([]);
    await expect(page.locator('[data-visual-state="source"]')).toContainText("can't be drawn");
    await expect(page.locator('[data-visual-state="source"] pre')).toContainText("A -->");
    expect(await page.evaluate(() => "mermaid" in window)).toBe(false);
    expect(await page.locator('iframe[src="/visual-frame/tool"]').getAttribute("sandbox")).toBe("allow-scripts");
    expect(await drawn(page).locator("iframe").getAttribute("sandbox")).not.toContain("allow-scripts");
    await context.close();
  });

  test("a hostile diagram runs nothing in the page", async ({ page, seedDoc }) => {
    const hostile = `%%{init: {"securityLevel": "loose", "htmlLabels": true, "themeCSS": "x{}</style><img src=x onerror=top.ran=1>"}}%%\nflowchart LR\n  A["<img src=x onerror='top.ran=2'><script>top.ran=3</script>Label"] --> B\n  click A "javascript:top.ran=4"\n  click B call alert()`;
    const id = await seedDoc("Hostile diagram", [fence("mermaid", hostile), fence("mermaid", FLOW), "End."].join("\n\n"));
    await openDoc(page, id);
    await setMode(page, "Read");
    await expect(page.getByTitle("Diagram").last()).toBeVisible();
    await page.waitForTimeout(1000);
    expect(await page.evaluate(() => (window as { ran?: unknown }).ran)).toBeUndefined();
    for (const frame of await drawn(page).locator("iframe").all()) {
      await expect(frame.contentFrame().locator("script, [onerror], a[href^='javascript']")).toHaveCount(0);
    }
  });

  test("redraws while its source is edited in Live", async ({ openLive }) => {
    const page = await openLive(["Above.", fence("mermaid", FLOW), "Last line."].join("\n\n"));
    const block = page.locator(".cm-content [data-live-block=visual]");
    await expect(block.frameLocator("iframe").getByText("Start here")).toBeVisible();
    const box = await stableBox(block);
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    const text = await editorText(page);
    await setCaret(page, text.indexOf("Start here"));
    await page.keyboard.type("Now ");
    const preview = page.locator(".vault-cm-visual-preview");
    await expect(preview.frameLocator("iframe").getByText("Now Start here")).toBeVisible();
  });
});

test("a visual as tall as its own frame stops growing", async ({ page, seedDoc }) => {
  const id = await seedDoc("Growing visual", [fence("html render", '<div style="height:100vh;margin-bottom:40px">Tall</div>'), "End."].join("\n\n"));
  await openDoc(page, id);
  await setMode(page, "Read");
  await expect(frameOf(page).getByText("Tall")).toBeVisible();
  await page.waitForTimeout(800);
  const height = (await drawn(page).locator("iframe").boundingBox())!.height;
  await page.waitForTimeout(800);
  expect((await drawn(page).locator("iframe").boundingBox())!.height).toBe(height);
  expect(height).toBeLessThan(400);
});

test.describe("in Live mode", () => {
  const DOC = ["# Live", "Above.", fence("svg", CIRCLE), "Below one.", fence("html render", CARD), "Below two.", "Last line."].join("\n\n");

  test("a click selects a visual, a double-click opens its source beside the drawing", async ({ openLive }) => {
    const page = await openLive(DOC);
    const visual = page.locator(".cm-content [data-live-block=visual]").first();
    await expect(visual.frameLocator("iframe").locator("#dot")).toBeVisible();
    await expect(page.locator(".cm-content")).not.toContainText("```svg");

    let box = await stableBox(visual);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.locator(".vault-cm-live-object-selected")).toHaveCount(1);
    await expect(page.getByRole("toolbar", { name: "Visual tools" })).toBeVisible();

    await page.waitForTimeout(600); // Not the first half of the double-click.
    box = await stableBox(visual);
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.locator(".cm-content")).toContainText("```svg");
    const preview = page.locator(".vault-cm-visual-preview");
    await expect(preview.frameLocator("iframe").locator("#dot")).toBeVisible();

    // Typing redraws in the same frame.
    await preview.locator("iframe").evaluate((frame) => frame.setAttribute("data-same", "yes"));
    const text = await editorText(page);
    await setCaret(page, text.indexOf("</svg>"));
    await page.keyboard.type('<rect id="new" width="9" height="9"/>');
    await expect(preview.frameLocator("iframe").locator("#new")).toBeVisible();
    await expect(preview.locator("iframe[data-same]")).toHaveCount(1);

    await page.locator(".cm-line", { hasText: "Last line." }).click();
    await expect(page.locator(".cm-content [data-live-block=visual]")).toHaveCount(2);
  });

  test("draws inside list items and quotes, which stay a list and a quote", async ({ openLive }) => {
    const indent = (text: string, prefix: string) => text.split("\n").map((line) => prefix + line).join("\n");
    const doc = [
      "- First item",
      "",
      indent(fence("svg", CIRCLE), "  "),
      "- Second item",
      "",
      "> Quoted",
      indent(fence("svg", CIRCLE.replace('id="dot"', 'id="quoted"')), "> "),
      "",
      "After.",
    ].join("\n");
    const page = await openLive(doc);
    const visuals = page.locator(".cm-content [data-live-block=visual]");
    await expect(visuals).toHaveCount(2);
    await expect(visuals.nth(0).frameLocator("iframe").locator("#dot")).toBeVisible();
    await expect(visuals.nth(1).frameLocator("iframe").locator("#quoted")).toBeVisible();
    await expect(page.locator(".cm-content")).not.toContainText("```svg");

    // One list of two items, the drawing in the first at its text's column.
    await expect(page.locator(".cm-content .vault-md-ul > .vault-md-li")).toHaveCount(2);
    await expect(visuals.nth(0).locator("xpath=ancestor::*[contains(@class, 'vault-md-li')]")).toHaveCount(1);
    const list = await stableBox(page.locator(".cm-content .vault-md-ul"));
    const drawing = await stableBox(visuals.nth(0));
    expect(drawing.x).toBeGreaterThan(list.x + 8);
    await expect(visuals.nth(1).locator("xpath=ancestor::*[contains(@class, 'vault-md-blockquote')]")).toHaveCount(1);

    // Clicking a drawing selects it, a double-click opens its source, as at the top level.
    const quoted = visuals.nth(1);
    await quoted.evaluate((element) => element.scrollIntoView({ block: "center" }));
    const box = await stableBox(quoted);
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.locator(".cm-content")).toContainText("> ```svg");
    await expect(page.locator(".vault-cm-visual-preview").frameLocator("iframe").locator("#quoted")).toBeVisible();
  });

  test("the Insert menu, /svg and /html start a drawing with its title selected", async ({ openLive }) => {
    const page = await openLive("# Drawings\n\nText.\n");
    await setCaret(page, (await editorText(page)).length);
    await page.getByTestId("toolbar-insert").click();
    await page.getByRole("menu").getByRole("menuitem", { name: "SVG drawing" }).click();
    await expect.poll(() => selectedText(page)).toBe("Title");
    await page.keyboard.type("Sales");
    expect(await editorText(page)).toContain("```svg\n<svg viewBox=\"0 0 600 270\">\n  <title>Sales</title>");
    await expect(page.locator(".vault-cm-visual-preview").frameLocator("iframe").locator("rect").first()).toBeVisible();

    await setCaret(page, (await editorText(page)).length);
    await page.keyboard.press("Enter");
    await page.keyboard.type("/html");
    await acceptCompletion(page, /HTML block/);
    await expect.poll(() => selectedText(page)).toBe("Title");
    expect(await editorText(page)).toContain("```html render\n<style>");
    const preview = page.locator(".vault-cm-visual-preview");
    await preview.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await expect(preview.frameLocator("iframe").locator(".card").first()).toBeVisible();
  });

  test("clicks below visuals land on the clicked line", async ({ openLive }) => {
    const page = await openLive(DOC);
    await expect(page.locator(".cm-content [data-live-block=visual]")).toHaveCount(2);
    await expect(page.locator(".cm-content [data-live-block=visual]").nth(1).frameLocator("iframe").locator(".card")).toBeVisible();
    for (const line of ["Below one.", "Below two.", "Last line."]) {
      const target = page.locator(".cm-line", { hasText: line });
      await target.evaluate((element) => element.scrollIntoView({ block: "center" }));
      const box = await stableBox(target);
      await page.mouse.click(box.x + 20, box.y + box.height / 2);
      await page.keyboard.type("@");
      expect((await editorText(page)).split("\n").find((entry) => entry.includes("@"))?.replace("@", "")).toBe(line);
      await page.keyboard.press("Backspace");
    }
  });
});
