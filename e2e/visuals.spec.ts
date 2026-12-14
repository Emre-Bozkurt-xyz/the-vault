import type { FrameLocator, Page } from "@playwright/test";

import { editorText, expect, openDoc, setCaret, sql, stableBox, test } from "./support/fixtures";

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

test("html with a script shows its source and says why", async ({ page, seedDoc }) => {
  const id = await seedDoc("Scripted visual", [fence("html render", "<p id=n></p><script>n.textContent='ran'</script>"), "End."].join("\n\n"));
  await openDoc(page, id);
  await setMode(page, "Read");
  const block = page.locator('.vault-md-visual[data-visual-state="source"]');
  await expect(block).toContainText("has a script");
  await expect(block.locator("pre")).toContainText("n.textContent");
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
