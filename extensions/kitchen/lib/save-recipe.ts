/**
 * "Save this recipe" (docs/32_KITCHEN_PLAN.md §6): a recipe an agent read from
 * a link, a caption, a photo or pasted text, written the way the user's own
 * recipes are: a short intro, the source, `## Ingredients` holding an
 * ingredient card, numbered `## Instructions` (cook mode's steps), then tips.
 */
import { formatAttributes } from "./blocks";
import { normalizeName } from "./pantry";

export type RecipeDraft = {
  title: string;
  intro?: string;
  source?: string;
  serves?: number;
  time?: string;
  ingredients: Array<{ group?: string; items: string[] }>;
  steps: string[];
  tips?: string[];
};

/** "(optional) 1 tbsp sugar" → "1 tbsp sugar (optional)", so the card reads the amount. */
export function ingredientLine(text: string): string {
  let line = text.trim().replace(/^(?:[-*+•]|\d{1,2}[.)])\s+/, "");
  const lead = /^\(([^)]*)\)\s*(.+)$/.exec(line);
  if (lead) line = `${lead[2]} (${lead[1]})`;
  return line;
}

/** A step without its own numbering ("1.", "Step 2:"), which the list supplies. */
export function stepLine(text: string): string {
  return text.trim().replace(/^(?:step\s*\d+\s*[:.)-]?|\d{1,2}[.)])\s*/i, "").replace(/\s*\n\s*/g, " ");
}

function sourceLine(source: string): string {
  const url = source.trim();
  if (!/^https?:\/\//i.test(url)) return `Source: ${url}`;
  let label = url;
  try {
    label = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    // Not a URL after all: keep it as written.
  }
  return `Source: [${label}](${url})`;
}

export function recipeMarkdown(draft: RecipeDraft): string {
  const attributes = formatAttributes({
    ...(draft.serves ? { serves: String(draft.serves) } : {}),
    ...(draft.time?.trim() ? { time: draft.time.trim() } : {}),
  });
  const card = [`:::ingredients${attributes ? `{${attributes}}` : ""}`];
  draft.ingredients.forEach((group, index) => {
    if (group.group?.trim()) {
      if (index > 0) card.push("");
      card.push(`### ${group.group.trim()}`);
    }
    card.push(...group.items.map((item) => `- ${ingredientLine(item)}`).filter((line) => line !== "- "));
  });
  card.push(":::");

  const blocks = [
    draft.intro?.trim(),
    draft.source?.trim() ? sourceLine(draft.source) : null,
    ["## Ingredients", ...card].join("\n"),
    draft.steps.length ? ["## Instructions", ...draft.steps.map((step, index) => `${index + 1}. ${stepLine(step)}`)].join("\n") : null,
    draft.tips?.length ? ["## Tips", ...draft.tips.map((tip, index) => `${index + 1}. ${stepLine(tip)}`)].join("\n") : null,
  ];
  return blocks.filter(Boolean).join("\n\n");
}

/**
 * The folder a recipe goes in, from what the agent said: a path ("Food/Mains")
 * as given; a name ("mains") as the one known folder ending in it; nothing, the
 * food folder. `known` is every folder path the food documents sit in.
 */
export function recipeFolder(
  folder: string | undefined,
  known: readonly string[],
): { ok: true; folder: string | null } | { ok: false; error: string } {
  const all = new Set<string>();
  for (const path of known) {
    const parts = path.split("/");
    for (let end = 1; end <= parts.length; end += 1) all.add(parts.slice(0, end).join("/"));
  }
  if (!folder?.trim()) return { ok: true, folder: null };
  const wanted = folder.trim().replace(/^\/+|\/+$/g, "");
  if (wanted.includes("/")) return { ok: true, folder: wanted };
  const matches = [...all].filter((path) => normalizeName(path.split("/").at(-1) ?? "") === normalizeName(wanted));
  if (matches.length === 1) return { ok: true, folder: matches[0] };
  const list = [...all].sort().join(", ") || "none yet";
  return {
    ok: false,
    error:
      matches.length > 1
        ? `"${wanted}" could be ${matches.join(" or ")}; pass the full path.`
        : `No folder called "${wanted}". Folders with food in them: ${list}. Pick one, pass a full path, or make the folder first.`,
  };
}
