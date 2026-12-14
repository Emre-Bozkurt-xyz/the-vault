import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { visualVariableNames, visualVariables } from "@/lib/visuals/variables";
import { cssValues } from "../../../scripts/generate-css-values.mjs";
import values from "./css-values.json";
import { svgAttributeValues, svgCommonAttributes, svgElements } from "./svg";

const read = (path: string) => readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), "utf8");

describe("css-values.json", () => {
  it("is what the script makes from the installed css-tree", () => {
    expect(values).toEqual(cssValues());
  });
});

describe("svg lists", () => {
  it("only nest elements they describe", () => {
    for (const [name, element] of Object.entries(svgElements)) {
      for (const child of element.children) expect(svgElements, `${child} in ${name}`).toHaveProperty(child);
    }
  });

  it("give values only to attributes they offer", () => {
    const attributes = new Set([...svgCommonAttributes, ...Object.values(svgElements).flatMap((element) => element.attributes)]);
    for (const name of Object.keys(svgAttributeValues)) expect(attributes).toContain(name);
  });
});

describe("a drawing's variables", () => {
  it("come from the app's tokens, but for the series colours and fonts", () => {
    const tokens = read("app/styles/tokens.css");
    for (const { name } of visualVariables) {
      if (!/^--(chart|font)-/.test(name)) expect(tokens, name).toMatch(new RegExp(`^\\s*${name}:`, "m"));
    }
  });

  it("are exactly the ones in the guide's table", () => {
    const guide = read("content/docs/customization/visuals.md");
    const start = guide.indexOf("| Variable | For |");
    const table = guide.slice(start, guide.indexOf("\n\n", start)).replace(/\r/g, "");
    const listed = new Set(Array.from(table.matchAll(/`(--[\w-]+)`/g), (match) => match[1]));
    if (/`--chart-1` to `--chart-8`/.test(table)) for (let index = 2; index < 8; index += 1) listed.add(`--chart-${index}`);
    expect([...listed].sort()).toEqual([...visualVariableNames].sort());
  });
});
