/**
 * SVG's elements and attributes, for completion in drawn blocks: the ones
 * people write by hand, not the whole specification. Colours and keyword values
 * of presentation attributes come from the CSS property of the same name.
 */

/** Attributes that are CSS properties too, so a stylesheet can set them. */
const presentation = [
  "fill",
  "stroke",
  "stroke-width",
  "stroke-dasharray",
  "stroke-dashoffset",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-opacity",
  "fill-opacity",
  "fill-rule",
  "opacity",
  "transform",
  "clip-path",
  "mask",
  "filter",
  "marker-start",
  "marker-mid",
  "marker-end",
  "display",
  "visibility",
  "pointer-events",
  "vector-effect",
  "color",
] as const;

const text = ["x", "y", "dx", "dy", "rotate", "textLength", "text-anchor", "dominant-baseline", "font-size", "font-family", "font-weight", "font-style", "letter-spacing"];
const region = ["x", "y", "width", "height"];
const shapes = ["g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "image", "use", "a", "foreignObject"];
const described = ["title", "desc"];
const definitions = ["defs", "style", "symbol", "linearGradient", "radialGradient", "pattern", "clipPath", "mask", "marker", "filter"];
const effects = ["feGaussianBlur", "feOffset", "feMerge", "feFlood", "feComposite", "feBlend", "feColorMatrix", "feDropShadow"];
const motion = ["animate", "animateTransform", "animateMotion"];
const any = [...shapes, ...described, ...definitions, ...motion];

type SvgElement = {
  /** Its own attributes, most used first. */
  attributes: readonly string[];
  /** What goes inside; empty for an element that only has attributes. */
  children: readonly string[];
};

const shape = (...attributes: string[]): SvgElement => ({ attributes, children: [...described, ...motion] });
const timing = ["attributeName", "from", "to", "by", "values", "dur", "begin", "repeatCount", "fill"];

export const svgElements: Readonly<Record<string, SvgElement>> = {
  svg: { attributes: ["viewBox", "width", "height", "preserveAspectRatio", "xmlns"], children: any },
  g: { attributes: [], children: any },
  path: shape("d", "pathLength"),
  rect: shape(...region, "rx", "ry"),
  circle: shape("cx", "cy", "r"),
  ellipse: shape("cx", "cy", "rx", "ry"),
  line: shape("x1", "y1", "x2", "y2"),
  polyline: shape("points"),
  polygon: shape("points"),
  text: { attributes: text, children: ["tspan", "textPath", "a", ...described, ...motion] },
  tspan: { attributes: text, children: ["tspan", "a"] },
  textPath: { attributes: ["href", "startOffset", "method", "spacing", "side"], children: ["tspan", "a"] },
  image: shape("href", ...region, "preserveAspectRatio"),
  use: shape("href", ...region),
  a: { attributes: ["href"], children: any },
  foreignObject: { attributes: region, children: [] },
  title: { attributes: [], children: [] },
  desc: { attributes: [], children: [] },
  style: { attributes: [], children: [] },
  defs: { attributes: [], children: any },
  symbol: { attributes: ["viewBox", ...region, "refX", "refY", "preserveAspectRatio"], children: any },
  linearGradient: { attributes: ["x1", "y1", "x2", "y2", "gradientUnits", "gradientTransform", "spreadMethod", "href"], children: ["stop"] },
  radialGradient: { attributes: ["cx", "cy", "r", "fx", "fy", "gradientUnits", "gradientTransform", "spreadMethod", "href"], children: ["stop"] },
  stop: { attributes: ["offset", "stop-color", "stop-opacity"], children: [] },
  pattern: { attributes: [...region, "patternUnits", "patternTransform", "viewBox"], children: any },
  clipPath: { attributes: ["clipPathUnits"], children: shapes },
  mask: { attributes: [...region, "maskUnits"], children: any },
  marker: { attributes: ["viewBox", "refX", "refY", "markerWidth", "markerHeight", "orient", "markerUnits"], children: any },
  filter: { attributes: [...region, "filterUnits"], children: effects },
  feGaussianBlur: { attributes: ["in", "stdDeviation", "result"], children: [] },
  feOffset: { attributes: ["in", "dx", "dy", "result"], children: [] },
  feMerge: { attributes: ["result"], children: ["feMergeNode"] },
  feMergeNode: { attributes: ["in"], children: [] },
  feFlood: { attributes: ["flood-color", "flood-opacity", "result"], children: [] },
  feComposite: { attributes: ["in", "in2", "operator", "result"], children: [] },
  feBlend: { attributes: ["in", "in2", "mode", "result"], children: [] },
  feColorMatrix: { attributes: ["in", "type", "values", "result"], children: [] },
  feDropShadow: { attributes: ["dx", "dy", "stdDeviation", "flood-color", "flood-opacity"], children: [] },
  animate: { attributes: timing, children: [] },
  animateTransform: { attributes: ["type", ...timing], children: [] },
  animateMotion: { attributes: ["path", "dur", "begin", "repeatCount", "rotate"], children: [] },
};

/** Attributes any element takes, after its own. */
export const svgCommonAttributes: readonly string[] = ["id", "class", "style", ...presentation, "role", "aria-label", "aria-hidden"];

/** Values that aren't a CSS property's. */
export const svgAttributeValues: Readonly<Record<string, readonly string[]>> = {
  gradientUnits: ["userSpaceOnUse", "objectBoundingBox"],
  patternUnits: ["userSpaceOnUse", "objectBoundingBox"],
  clipPathUnits: ["userSpaceOnUse", "objectBoundingBox"],
  maskUnits: ["userSpaceOnUse", "objectBoundingBox"],
  filterUnits: ["userSpaceOnUse", "objectBoundingBox"],
  markerUnits: ["strokeWidth", "userSpaceOnUse"],
  spreadMethod: ["pad", "reflect", "repeat"],
  orient: ["auto", "auto-start-reverse"],
  preserveAspectRatio: ["xMidYMid meet", "xMidYMid slice", "xMinYMin meet", "none"],
  repeatCount: ["indefinite"],
  role: ["img", "presentation"],
  xmlns: ["http://www.w3.org/2000/svg"],
};
