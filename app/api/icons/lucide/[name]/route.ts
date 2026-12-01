import { icons } from "lucide-react";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ name: string }> };
type IconNode = [tag: string, attrs: Record<string, string | number>][];
/** lucide-react icons are `forwardRef` objects whose render returns `<Icon iconNode=… />`. */
type LucideComponent = { render?: (props: object, ref: null) => { props?: { iconNode?: IconNode } } };

const iconName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const library = icons as unknown as Record<string, LucideComponent>;

/** `arrow-down-0-1` → `ArrowDown01`, the key lucide-react exports it under. */
function exportName(name: string) {
  return name
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

function attribute(name: string, value: string | number) {
  const kebab = name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  const escaped = String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  return ` ${kebab}="${escaped}"`;
}

/** The icon's shapes as an SVG document, with lucide's default attributes. */
function iconSvg(node: IconNode) {
  const children = node
    .map(([tag, attrs]) => {
      const rendered = Object.entries(attrs)
        .filter(([key]) => key !== "key")
        .map(([key, value]) => attribute(key, value))
        .join("");
      return `<${tag}${rendered}/>`;
    })
    .join("");
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" ' +
    'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    children +
    "</svg>"
  );
}

/**
 * `GET /api/icons/lucide/<name>`: one Lucide icon as an SVG, for the rare
 * callout whose CSS snippet asks for a custom `--callout-icon`
 * (`CalloutIcon.tsx`). Serving it here keeps the ~2,000-icon map out of every
 * document page's client bundle: `lucide-react/dynamic` built a chunk per
 * icon, which made the first dev compile of a document route need 12 GB.
 * The SVG is written from the icon's shape data rather than rendered:
 * Next forbids `react-dom/server` in route handlers at build time.
 * Static, public and identical for everyone, so it caches for a day.
 */
export async function GET(_request: Request, context: RouteContext) {
  const { name } = await context.params;
  const Icon = iconName.test(name) ? library[exportName(name)] : undefined;
  const node = Icon?.render?.({}, null)?.props?.iconNode;

  if (!Array.isArray(node)) {
    return new Response("Not found.", { status: 404, headers: { "Cache-Control": "public, max-age=3600" } });
  }

  return new Response(iconSvg(node), {
    headers: {
      "Content-Type": "image/svg+xml",
      "Cache-Control": "public, max-age=86400, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
