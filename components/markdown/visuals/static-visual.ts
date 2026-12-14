import type { VisualKind } from "@/lib/visuals/fence";

/**
 * Drawing SVG and script-free HTML (docs/36_RENDERED_VISUALS_PLAN.md).
 *
 * What an author writes goes into an iframe where nothing can run and nothing
 * can load. Three layers, the first two enforced by the browser:
 *
 * 1. the frame's `sandbox` has no `allow-scripts`;
 * 2. the frame's own CSP blocks every script and every network request;
 * 3. `parseVisual` takes out what could do either.
 *
 * The frame does have `allow-same-origin`, which is what lets Vault measure it.
 * That is safe only because of layer 1: NEVER add `allow-scripts` here. Anything
 * that has to run script needs a frame with an opaque origin instead.
 */
export const STATIC_VISUAL_SANDBOX = "allow-same-origin allow-popups allow-popups-to-escape-sandbox";

/** The empty document every static frame starts from. `body` is filled in by `fillStaticFrame`. */
export function staticFrameDocument(origin: string) {
  // `srcdoc` also inherits the page's policy; a stricter page only narrows this.
  const policy = `default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src ${origin}`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"></head><body></body></html>`;
}

export type ParsedVisual =
  | {
      status: "ready";
      nodes: DocumentFragment;
      /** The author's stylesheets, in order. */
      styles: string[];
      body: { className: string; style: string };
      /** The visual's own title, for screen readers. */
      title: string | null;
      /** It refers to pictures or files the frame will not load. */
      hasBlockedContent: boolean;
    }
  | { status: "script"; title?: string }
  | { status: "empty" };

/** Elements that only load, run or redirect something. */
const droppedElements =
  "script, noscript, iframe, frame, frameset, object, embed, applet, base, link, meta, audio, video, source, track, portal, template";

/** Attributes that take a URL or markup, other than the ones handled below. */
const droppedAttributes = new Set(["srcdoc", "srcset", "action", "formaction", "ping", "background", "autofocus", "nonce"]);

/** Parses and cleans a visual's source. Nothing runs or loads here: the document is inert. */
export function parseVisual(source: string, kind: VisualKind, origin: string): ParsedVisual {
  const parsed = new DOMParser().parseFromString(source, "text/html");

  // Half of a page that needs script is misleading: say so instead. An SVG's
  // script is an extra, and the picture stands without it.
  if (kind === "html" && needsScript(parsed)) return { status: "script", title: parsed.title.trim() || undefined };

  let content: ParentNode = parsed.body;
  if (kind === "svg") {
    const svg = parsed.querySelector("svg");
    if (!svg) return { status: "empty" };
    giveViewBox(svg);
    const only = parsed.createDocumentFragment();
    only.append(svg);
    content = only;
  }

  let hasBlockedContent = content.querySelector("iframe, object, embed, audio, video, link[rel~=stylesheet i]") !== null;
  for (const element of parsed.head.querySelectorAll("link[rel~=stylesheet i]")) {
    hasBlockedContent = true;
    element.remove();
  }

  const styles: string[] = [];
  for (const root of kind === "html" ? [parsed.head, content] : [content]) {
    for (const style of root.querySelectorAll("style")) {
      const css = style.textContent ?? "";
      if (loadsFromCss(css)) hasBlockedContent = true;
      styles.push(css);
      style.remove();
    }
  }

  for (const element of content.querySelectorAll(droppedElements)) element.remove();
  for (const element of content.querySelectorAll("*")) {
    if (cleanAttributes(element, origin)) hasBlockedContent = true;
  }

  const title = (kind === "svg" ? content.querySelector("svg > title")?.textContent : parsed.title)?.trim() || null;
  const body = {
    className: kind === "html" ? parsed.body.className : "",
    style: kind === "html" ? (parsed.body.getAttribute("style") ?? "") : "",
  };
  const nodes = parsed.createDocumentFragment();
  nodes.append(...content.childNodes);

  if (!nodes.firstElementChild && !nodes.textContent?.trim()) return { status: "empty" };
  return { status: "ready", nodes, styles, body, title, hasBlockedContent };
}

/** The frame's policy stops these; this only decides whether to tell the reader. */
function loadsFromCss(css: string) {
  return /@import|url\(\s*['"]?\s*(?:https?:)?\/\//i.test(css);
}

function needsScript(parsed: Document) {
  for (const script of parsed.querySelectorAll("script")) {
    const type = script.getAttribute("type")?.trim().toLowerCase() ?? "";
    // `application/json` and friends are data blocks, which never run.
    if (!type || type === "module" || /(java|ecma)script/.test(type)) return true;
  }
  return [...parsed.querySelectorAll("*")].some((element) =>
    [...element.attributes].some(({ name, value }) => /^on/i.test(name) || (/href$/i.test(name) && /^\s*javascript:/i.test(value))),
  );
}

/** Cleans one element's attributes. True when it pointed at something the frame won't load. */
function cleanAttributes(element: Element, origin: string) {
  let blocked = false;
  const tag = element.localName.toLowerCase();

  // SMIL animation can write an attribute after it was cleaned.
  if (/^(animate|set)/.test(tag) && /^(on|(xlink:)?href$)/i.test(element.getAttribute("attributeName")?.trim() ?? "")) {
    element.remove();
    return false;
  }

  for (const attribute of [...element.attributes]) {
    const name = attribute.name.toLowerCase();
    const value = attribute.value.trim();

    if (name.startsWith("on") || droppedAttributes.has(name)) {
      element.removeAttributeNode(attribute);
    } else if (name === "style") {
      if (loadsFromCss(value)) blocked = true;
    } else if ((tag === "a" || tag === "area") && /^(xlink:)?href$/.test(name)) {
      element.removeAttributeNode(attribute);
      linkTo(element, value, origin);
    } else if (name === "src" || name === "href" || name === "xlink:href" || name === "poster") {
      if (/^data:image\//i.test(value) || (name !== "src" && value.startsWith("#"))) continue;
      element.removeAttributeNode(attribute);
      if (value) blocked = true;
    }
  }

  return blocked;
}

/** Links open outside the frame, or not at all: inside it they would replace the visual. */
function linkTo(element: Element, value: string, origin: string) {
  if (!value || value.startsWith("#")) return;
  let url: URL;
  try {
    url = new URL(value, origin);
  } catch {
    return;
  }
  if (!["http:", "https:", "mailto:"].includes(url.protocol)) return;
  element.setAttribute("href", url.href);
  element.setAttribute("target", "_blank");
  element.setAttribute("rel", "noopener noreferrer");
}

/** An SVG with only a fixed size is cut off on a narrow screen; with a view box it scales. */
function giveViewBox(svg: Element) {
  if (svg.hasAttribute("viewBox")) return;
  const [width, height] = ["width", "height"].map((name) => {
    const value = svg.getAttribute(name) ?? "";
    return /^\s*\d*\.?\d+(px)?\s*$/i.test(value) ? Number.parseFloat(value) : 0;
  });
  if (width > 0 && height > 0) svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
}

/** Puts a parsed visual into its (loaded) frame, replacing what it showed. */
export function fillStaticFrame(frame: Document, visual: Extract<ParsedVisual, { status: "ready" }>, theme: string) {
  // The page's nonce, for when its strict policy is enforced and inherited here.
  const nonce = document.querySelector<HTMLElement>("script[nonce]")?.nonce ?? "";
  const styleElement = (css: string, role: "theme" | "author") => {
    const style = frame.createElement("style");
    if (nonce) style.setAttribute("nonce", nonce);
    style.dataset.vault = role;
    style.textContent = css;
    return style;
  };

  for (const style of frame.head.querySelectorAll("style")) style.remove();
  frame.head.append(styleElement(theme, "theme"), ...visual.styles.map((css) => styleElement(css, "author")));
  frame.body.className = visual.body.className;
  frame.body.setAttribute("style", visual.body.style);
  frame.body.replaceChildren(frame.importNode(visual.nodes, true));
}

/** Restyles a drawn visual after the page's theme changed. */
export function setStaticFrameTheme(frame: Document, theme: string) {
  const style = frame.head.querySelector<HTMLStyleElement>('style[data-vault="theme"]');
  if (style && style.textContent !== theme) style.textContent = theme;
}
