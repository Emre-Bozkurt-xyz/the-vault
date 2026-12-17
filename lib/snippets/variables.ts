import type { DocumentedVariable } from "@/lib/visuals/variables";

/**
 * Custom properties a snippet may read without defining them: the app's theme
 * tokens (`app/styles/tokens.css`; readable, though only some are promised
 * in the guide), the callout variables, and the document variables Vault sets
 * from a `:scope` rule. Anything else that a snippet reads but never sets is
 * reported as an `info` diagnostic, which catches typos. Kept in step with
 * tokens.css by `variables.test.ts`.
 */
export const themeTokenVariables: ReadonlySet<string> = new Set([
  "--accent",
  "--accent-foreground",
  "--app-bg",
  "--background",
  "--border",
  "--card",
  "--card-foreground",
  "--chart-1",
  "--chart-2",
  "--chart-3",
  "--chart-4",
  "--chart-5",
  "--code-function",
  "--code-keyword",
  "--code-number",
  "--code-string",
  "--code-type",
  "--color-accent",
  "--color-accent-foreground",
  "--color-background",
  "--color-border",
  "--color-card",
  "--color-card-foreground",
  "--color-chart-1",
  "--color-chart-2",
  "--color-chart-3",
  "--color-chart-4",
  "--color-chart-5",
  "--color-destructive",
  "--color-foreground",
  "--color-input",
  "--color-muted",
  "--color-muted-foreground",
  "--color-popover",
  "--color-popover-foreground",
  "--color-primary",
  "--color-primary-foreground",
  "--color-ring",
  "--color-secondary",
  "--color-secondary-foreground",
  "--color-sidebar",
  "--color-sidebar-accent",
  "--color-sidebar-accent-foreground",
  "--color-sidebar-border",
  "--color-sidebar-foreground",
  "--color-sidebar-primary",
  "--color-sidebar-primary-foreground",
  "--color-sidebar-ring",
  "--color-vault-caret",
  "--destructive",
  "--font-heading",
  "--font-mono",
  "--font-sans",
  "--foreground",
  "--input",
  "--muted",
  "--muted-foreground",
  "--popover",
  "--popover-foreground",
  "--primary",
  "--primary-foreground",
  "--radius",
  "--radius-2xl",
  "--radius-3xl",
  "--radius-4xl",
  "--radius-lg",
  "--radius-md",
  "--radius-sm",
  "--radius-xl",
  "--ring",
  "--secondary",
  "--secondary-foreground",
  "--sidebar",
  "--sidebar-accent",
  "--sidebar-accent-foreground",
  "--sidebar-border",
  "--sidebar-foreground",
  "--sidebar-primary",
  "--sidebar-primary-foreground",
  "--sidebar-ring",
  "--vault-caret",
  "--vault-ink",
  "--vault-paper",
]);

/** Offered first by the snippet editor: the variables the guide names, then Vault's own for documents. */
const documentedVariables: readonly DocumentedVariable[] = [
  { name: "--foreground", kind: "color", use: "text" },
  { name: "--background", kind: "color", use: "the page" },
  { name: "--muted-foreground", kind: "color", use: "quieter text" },
  { name: "--card", kind: "color", use: "surfaces" },
  { name: "--card-foreground", kind: "color", use: "text on surfaces" },
  { name: "--border", kind: "color", use: "hairlines" },
  { name: "--primary", kind: "color", use: "emphasis" },
  { name: "--accent", kind: "color", use: "highlight" },
  { name: "--font-sans", kind: "font", use: "text font" },
  { name: "--font-heading", kind: "font", use: "heading font" },
  { name: "--font-mono", kind: "font", use: "code font" },
  { name: "--radius", kind: "size", use: "corner size" },
  // Read through `rgb(var(--callout-color))`: three numbers, not a colour.
  { name: "--callout-color", kind: "size", use: "a callout's colour, as r, g, b" },
  { name: "--callout-icon", kind: "size", use: "a callout's icon, lucide-…" },
  { name: "--vault-doc-line-height", kind: "size", use: "the document's line height" },
];

/** Every variable the snippet editor offers. Tailwind's `--color-*` copies are left out. */
export const snippetVariables: readonly DocumentedVariable[] = [
  ...documentedVariables,
  ...[...themeTokenVariables]
    .filter((name) => !name.startsWith("--color-") && !documentedVariables.some((variable) => variable.name === name))
    .map((name): DocumentedVariable => ({ name, kind: /^--(radius|app-bg)/.test(name) ? "size" : "color", use: "theme" })),
];

const knownPrefixes = ["--callout-", "--vault-doc-"];

export function isKnownSnippetVariable(name: string): boolean {
  return themeTokenVariables.has(name) || knownPrefixes.some((prefix) => name.startsWith(prefix));
}
