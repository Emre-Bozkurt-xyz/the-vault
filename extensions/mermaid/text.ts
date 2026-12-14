/** A wide diagram shrinks to fit only so far, then scrolls sideways: its text must stay legible. */
const SMALLEST_SCALE = 0.5;

export function keepReadable(svg: string) {
  return svg.replace(/^(<svg\b[^>]*\sstyle="[^"]*?)max-width:\s*([\d.]+)px;?/, (_match, before: string, width: string) => {
    const natural = Number.parseFloat(width);
    return `${before}max-width: ${width}px; min-width: min(${Math.round(natural * SMALLEST_SCALE)}px, ${width}px);`;
  });
}

/** Mermaid's parse errors are several lines, the first of which says where. */
export function readableError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const lines = message.split("\n").map((line) => line.trim()).filter((line) => line && !/^-+\^$/.test(line));
  return lines.slice(0, 2).join(" ").slice(0, 300) || "Mermaid could not read this diagram.";
}
