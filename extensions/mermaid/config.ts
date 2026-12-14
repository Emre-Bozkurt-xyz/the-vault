import type { VisualTheme } from "@/lib/extension-api/react";

/** Mermaid's scales have twelve steps. */
const scale = (prefix: string, color: (index: number) => string) =>
  Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`${prefix}${index}`, color(index)]));

/** `amount` of one `#rrggbb` colour in another. */
export function mix(color: string, into: string, amount: number) {
  const channel = (hex: string, at: number) => Number.parseInt(hex.slice(at, at + 2), 16);
  return `#${[1, 3, 5]
    .map((at) => Math.round(channel(color, at) * amount + channel(into, at) * (1 - amount)).toString(16).padStart(2, "0"))
    .join("")}`;
}

/**
 * Mermaid's configuration for the page's theme. `strict` and the limits are
 * Mermaid's own defaults, named because a diagram must not loosen them (its
 * `%%{init}%%` line can't: both are on Mermaid's `secure` list).
 */
export function mermaidConfig({ scheme, colors, chart, fontFamily, fontSize }: VisualTheme) {
  const series = (prefix: string, from: number) =>
    Object.fromEntries(chart.map((color, index) => [`${prefix}${index + from}`, color]));

  return {
    startOnLoad: false,
    securityLevel: "strict",
    maxTextSize: 50_000,
    maxEdges: 500,
    suppressErrorRendering: true,
    theme: "base",
    look: "classic",
    fontFamily,
    fontSize,
    // Otherwise it takes the width of the (hidden, wide) frame it is drawn in.
    gantt: { useWidth: 720, barHeight: 24, fontSize: 13, sectionFontSize: 13, leftPadding: 90 },
    themeVariables: {
      darkMode: scheme === "dark",
      fontFamily,
      fontSize: `${fontSize}px`,
      background: colors.background,
      textColor: colors.foreground,
      titleColor: colors.foreground,
      lineColor: colors["muted-foreground"],
      // Nodes: quiet boxes in the page's own surfaces.
      primaryColor: colors.muted,
      primaryTextColor: colors.foreground,
      primaryBorderColor: colors["muted-foreground"],
      secondaryColor: colors.accent,
      secondaryTextColor: colors.foreground,
      secondaryBorderColor: colors.border,
      tertiaryColor: colors.card,
      tertiaryTextColor: colors.foreground,
      tertiaryBorderColor: colors.border,
      clusterBkg: colors.card,
      clusterBorder: colors.border,
      edgeLabelBackground: colors.background,
      noteBkgColor: colors.accent,
      noteTextColor: colors.foreground,
      noteBorderColor: colors.border,
      errorBkgColor: colors.muted,
      errorTextColor: colors.foreground,
      // Data: the series colours, in their order.
      ...series("pie", 1),
      pieStrokeColor: colors.background,
      pieOuterStrokeColor: colors.border,
      pieTitleTextColor: colors.foreground,
      pieLegendTextColor: colors.foreground,
      pieSectionTextColor: "#ffffff",
      pieOpacity: "1",
      ...series("git", 0),
      // Mind maps and timelines: the series colours as quiet tints, so the
      // page's text colour reads on all of them.
      ...scale("cScale", (index) => mix(chart[index % chart.length], colors.background, 0.28)),
      ...scale("cScalePeer", (index) => mix(chart[index % chart.length], colors.background, 0.6)),
      ...scale("cScaleLabel", () => colors.foreground),
      sectionBkgColor: colors.card,
      sectionBkgColor2: colors.card,
      altSectionBkgColor: colors.background,
      gridColor: colors.border,
      todayLineColor: colors.destructive,
      taskBkgColor: colors.accent,
      taskBorderColor: colors.border,
      taskTextColor: colors.foreground,
      taskTextLightColor: colors.foreground,
      taskTextDarkColor: colors.foreground,
      taskTextOutsideColor: colors.foreground,
      activeTaskBkgColor: colors.accent,
      activeTaskBorderColor: chart[0],
      doneTaskBkgColor: colors.muted,
      doneTaskBorderColor: colors.border,
      critBkgColor: colors.accent,
      critBorderColor: colors.destructive,
      xyChart: {
        backgroundColor: colors.background,
        titleColor: colors.foreground,
        xAxisLabelColor: colors["muted-foreground"],
        xAxisTitleColor: colors.foreground,
        xAxisTickColor: colors.border,
        xAxisLineColor: colors.border,
        yAxisLabelColor: colors["muted-foreground"],
        yAxisTitleColor: colors.foreground,
        yAxisTickColor: colors.border,
        yAxisLineColor: colors.border,
        plotColorPalette: chart.join(","),
      },
    },
  };
}
