import mermaidPackage from "mermaid/package.json";

import { createSandboxTool, type VisualTheme } from "@/lib/extension-api/react";

import { mermaidConfig } from "./config";

/**
 * Mermaid, in an isolated frame of its own. It turns whatever an author wrote
 * into markup and has had injection bugs under its safest settings, so it
 * never runs in Vault's page, and what it returns is drawn as untrusted SVG.
 * Never import `mermaid` itself here.
 */
const renderer = createSandboxTool({
  code: `
    const { default: mermaid } = await import("/vendor/mermaid/${mermaidPackage.version}/mermaid.esm.min.mjs");
    const style = document.head.appendChild(document.createElement("style"));
    answer(async ({ source, css, config }) => {
      if (style.textContent !== css) {
        style.textContent = css;
        // Labels are sized by measuring them, so the page's fonts come first.
        await Promise.race([
          Promise.all([...document.fonts].map((font) => font.load().catch(() => {}))),
          new Promise((resolve) => setTimeout(resolve, 3000)),
        ]);
      }
      mermaid.initialize(config);
      return (await mermaid.render("diagram", source)).svg;
    });
  `,
});

const MAX_KEPT = 60;
const drawn = new Map<string, Promise<string>>();

/** The diagram as SVG text, in the page's theme. Rejects with Mermaid's message. */
export function drawDiagram(source: string, theme: VisualTheme): Promise<string> {
  const key = `${theme.css}\n${source}`;
  const known = drawn.get(key);
  if (known) return known;

  const result = renderer.call({ source, css: theme.css, config: mermaidConfig(theme) }).then((svg) => {
    if (typeof svg !== "string") throw new Error("Mermaid returned no drawing.");
    return svg;
  });
  drawn.set(key, result);
  result.catch(() => drawn.delete(key));
  if (drawn.size > MAX_KEPT) drawn.delete(drawn.keys().next().value!);
  return result;
}
