/**
 * The variables a drawn fence (`svg`, `html render`) can use: the one list
 * behind the frame that defines them (`visual-theme.ts`), completion, the
 * warning agents get for an unknown one (`check.ts`) and, through a test, the
 * guide's table. CSS snippets have their own list (`lib/snippets/variables.ts`),
 * because some names mean something else there: `--chart-1` is a grey in the app
 * and a series colour in a drawing.
 */
export const sharedColorNames = [
  "background",
  "foreground",
  "card",
  "card-foreground",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "primary",
  "primary-foreground",
  "border",
  "destructive",
] as const;

export type SharedColorName = (typeof sharedColorNames)[number];

/**
 * `--chart-1` to `--chart-8`: series colours, to be used in this order. The
 * app's own `--chart-*` are greys. Neighbours stay apart for colour-blind
 * readers, checked against every theme's background (the dataviz validator,
 * 2026-12-14); in the light set 2 to 5 are under 3:1, so label those directly.
 */
export const chartColors = {
  light: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
  dark: ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"],
} as const;

/** Vault's fonts, by the name a drawing uses, and the app variable each comes from. */
export const fontVariables = {
  "--font-sans": "--font-ui",
  "--font-heading": "--font-display",
  "--font-mono": "--font-mono-src",
} as const;

export type DocumentedVariable = {
  name: string;
  kind: "color" | "font" | "size";
  /** A few words, shown beside the name. */
  use: string;
};

const colorUses: Record<SharedColorName, string> = {
  background: "the page",
  foreground: "text",
  card: "panels",
  "card-foreground": "text on panels",
  muted: "soft fills",
  "muted-foreground": "quieter text",
  accent: "highlight",
  "accent-foreground": "text on a highlight",
  primary: "emphasis",
  "primary-foreground": "text on emphasis",
  border: "lines, axes, outlines",
  destructive: "warning",
};

export const visualVariables: readonly DocumentedVariable[] = [
  ...chartColors.light.map((_, index): DocumentedVariable => ({
    name: `--chart-${index + 1}`,
    kind: "color",
    use: `data series ${index + 1}`,
  })),
  ...sharedColorNames.map((name): DocumentedVariable => ({ name: `--${name}`, kind: "color", use: colorUses[name] })),
  { name: "--font-sans", kind: "font", use: "text font" },
  { name: "--font-heading", kind: "font", use: "heading font" },
  { name: "--font-mono", kind: "font", use: "code font" },
  { name: "--radius", kind: "size", use: "corner size" },
];

export const visualVariableNames: ReadonlySet<string> = new Set(visualVariables.map((variable) => variable.name));
