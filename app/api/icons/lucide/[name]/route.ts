import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { icons } from "lucide-react";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ name: string }> };

const iconName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const library = icons as unknown as Record<string, ComponentType<Record<string, unknown>>>;

/** `arrow-down-0-1` → `ArrowDown01`, the key lucide-react exports it under. */
function exportName(name: string) {
  return name
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

/**
 * `GET /api/icons/lucide/<name>`: one Lucide icon as an SVG, for the rare
 * callout whose CSS snippet asks for a custom `--callout-icon`
 * (`CalloutIcon.tsx`). Serving it here keeps the ~2,000-icon map out of every
 * document page's client bundle: `lucide-react/dynamic` built a chunk per
 * icon, which made the first dev compile of a document route need 12 GB.
 * Static, public and identical for everyone, so it caches for a day.
 */
export async function GET(_request: Request, context: RouteContext) {
  const { name } = await context.params;
  const Icon = iconName.test(name) ? library[exportName(name)] : undefined;

  if (!Icon) {
    return new Response("Not found.", { status: 404, headers: { "Cache-Control": "public, max-age=3600" } });
  }

  const svg = renderToStaticMarkup(createElement(Icon, { size: 24 }));
  return new Response(svg, {
    headers: {
      "Content-Type": "image/svg+xml",
      "Cache-Control": "public, max-age=86400, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
