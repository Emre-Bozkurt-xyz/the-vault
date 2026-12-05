import { writeFileSync } from "node:fs";

import { expect, openDoc, test } from "./support/fixtures";

/**
 * Live-mode typing latency in a large document (performance plan, slice 4).
 * Skipped unless `VAULT_PERF=1`, so the regular suite never runs it:
 *
 *   VAULT_PERF=1 E2E_BASE_URL=http://localhost:3013 npx playwright test e2e/live-typing.perf.spec.ts
 *
 * Seeds a ~2,000-line document with 700 headings plus tables, math, callouts,
 * fences and lists, puts the caret in a paragraph in the middle, and types.
 * Key-to-frame is the keydown event's timestamp to the end of the first frame
 * painted after the resulting transaction (a task posted from the next
 * `requestAnimationFrame` callback, which runs after CodeMirror's own measure
 * pass and after paint). Reports median and p95 over `VAULT_PERF_KEYS` keys
 * (default 80) after 10 warm-up keys. `VAULT_PERF_PROFILE=<file>` also saves a
 * CPU profile of the measured keys (open it in Chrome DevTools).
 *
 * Numbers are directional: run against the dev server they include React's
 * development build, and they vary with the machine and its load. Compare
 * before/after by interleaving runs on the same server. Another e2e run's
 * global setup signs the dev owner in again, which ends this run's session.
 */
test.skip(!process.env.VAULT_PERF, "Performance measurement: set VAULT_PERF=1 to run.");
// Playwright's trace recorder snapshots the DOM on every action, inside the page.
test.use({ trace: "off", screenshot: "off" });

/** The document: 700 headings in 2,065 lines, with every Live block kind. */
function largeLiveDocument() {
  const lines: string[] = ["# Large Live document", ""];

  for (let section = 1; section <= 699; section += 1) {
    lines.push(`## Section ${section}`);
    lines.push(
      `Paragraph ${section} with **bold**, *emphasis*, \`code\`, a [link](https://example.com/${section}) and [[Note ${section}]].`,
    );

    switch (section % 20) {
      case 1:
        lines.push("", "| Name | Value |", "| ---- | ----- |", `| a${section} | 1 |`, `| b${section} | 2 |`);
        break;
      case 3:
        lines.push("", "$$", `x_${section} = \\frac{a}{b}`, "$$");
        break;
      case 5:
        lines.push("", `> [!note] Callout ${section}`, "> Body of the callout.");
        break;
      case 7:
        lines.push("", "```ts", `const value${section} = ${section};`, "```");
        break;
      case 9:
        lines.push("", "- item one", "- [ ] task two");
        break;
    }
  }

  return `${lines.join("\n")}\n`;
}

type Sample = { latency: number };

function percentile(sorted: number[], fraction: number) {
  return sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)];
}

test("key-to-frame while typing in the middle of a large Live document", async ({ page, seedDoc }) => {
  test.setTimeout(600_000);
  const markdown = largeLiveDocument();
  const lineCount = markdown.split("\n").length - 1;
  const headingCount = markdown.split("\n").filter((line) => /^#{1,6} /.test(line)).length;
  await openDoc(page, await seedDoc("perf typing", markdown));
  // Let the parser finish and the first-visit work settle.
  await page.waitForTimeout(3000);

  // A paragraph near the middle, caret at its end.
  const target = "Paragraph 350 with";
  await page.evaluate((needle) => {
    type View = {
      focus(): void;
      dispatch(spec: unknown): void;
      state: { doc: { toString(): string } };
    };
    const view = (document.querySelector(".cm-content") as HTMLElement & { cmTile: { root: { view: View } } }).cmTile.root.view;
    const text = view.state.doc.toString();
    const start = text.indexOf(needle);
    const end = text.indexOf("\n", start);
    view.focus();
    view.dispatch({ selection: { anchor: end }, scrollIntoView: true });
  }, target);
  await page.waitForTimeout(500);

  // Instrument: keydown timestamp → the first frame after it has painted.
  await page.evaluate(() => {
    const store = window as unknown as { __perfSamples: Sample[] };
    store.__perfSamples = [];
    window.addEventListener(
      "keydown",
      (event) => {
        const start = event.timeStamp;
        // After this input task (CodeMirror dispatches in it), the next frame
        // runs CodeMirror's measure, then ours, then paints.
        setTimeout(() => {
          requestAnimationFrame(() => {
            const channel = new MessageChannel();
            channel.port1.onmessage = () => {
              store.__perfSamples.push({ latency: performance.now() - start });
            };
            channel.port2.postMessage(null);
          });
        }, 0);
      },
      { capture: true },
    );
  });

  const keys = Number(process.env.VAULT_PERF_KEYS ?? 80);
  const warmup = 10;
  const letters = "the quick brown fox jumps over the lazy dog ";
  const typeKeys = async (count: number, offset: number) => {
    for (let index = 0; index < count; index += 1) {
      await page.keyboard.press(letters[(offset + index) % letters.length] === " " ? "Space" : letters[(offset + index) % letters.length]);
      await page.waitForTimeout(120);
    }
  };

  await typeKeys(warmup, 0);
  await page.evaluate(() => {
    (window as unknown as { __perfSamples: Sample[] }).__perfSamples = [];
  });

  const profileFile = process.env.VAULT_PERF_PROFILE;
  const cdp = profileFile ? await page.context().newCDPSession(page) : null;
  if (cdp) {
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 100 });
    await cdp.send("Profiler.start");
  }

  await typeKeys(keys, warmup);
  await page.waitForTimeout(500);

  if (cdp && profileFile) {
    const { profile } = await cdp.send("Profiler.stop");
    writeFileSync(profileFile, JSON.stringify(profile));
  }

  const samples = await page.evaluate(
    () => (window as unknown as { __perfSamples: Sample[] }).__perfSamples,
  );
  const latencies = samples.map((sample) => sample.latency).sort((a, b) => a - b);
  expect(latencies.length).toBeGreaterThanOrEqual(keys * 0.9);
  const median = percentile(latencies, 0.5);
  const p95 = percentile(latencies, 0.95);

  // Typed text landed where intended.
  const typed = await page.evaluate((needle) => {
    const view = (document.querySelector(".cm-content") as HTMLElement & {
      cmTile: { root: { view: { state: { doc: { toString(): string } } } } };
    }).cmTile.root.view;
    const text = view.state.doc.toString();
    const start = text.indexOf(needle);
    return text.slice(start, text.indexOf("\n", start));
  }, target);
  expect(typed).toContain("the quick brown");

  const summary = `lines=${lineCount} headings=${headingCount} keys=${latencies.length} median=${median.toFixed(1)}ms p95=${p95.toFixed(1)}ms min=${latencies[0].toFixed(1)}ms max=${latencies[latencies.length - 1].toFixed(1)}ms`;
  console.log(`[live-typing perf] ${summary}`);
  test.info().annotations.push({ type: "perf", description: summary });
});
