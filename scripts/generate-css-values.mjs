/**
 * Writes `lib/code/completion/css-values.json`: every standard CSS property (SVG's
 * included) and the keywords it takes, from css-tree's copy of MDN's data (CC0). Run it by hand after
 * updating css-tree; a test compares the file with a fresh run.
 *
 *   node scripts/generate-css-values.mjs
 *
 * A property that takes a colour is marked with `"<color>"` instead of listing
 * 148 names.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { lexer } from "css-tree";

const output = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../lib/code/completion/css-values.json");

/** Types whose keywords would drown a property's own. */
const skipped = new Set(["system-color", "deprecated-system-color", "named-color", "font-family", "generic-family", "custom-ident"]);

function keywordsOf(syntax, seen = new Set(), found = new Set()) {
  const visit = (node) => {
    if (!node) return;
    if (node.type === "Keyword") {
      if (/^-?[a-z][a-z0-9-]*$/i.test(node.name) && !/^-(moz|ms|o|khtml|webkit)-/.test(node.name)) found.add(node.name);
    } else if (node.type === "Group") {
      // A function's arguments sit beside it in the group, up to its `)`.
      let depth = 0;
      for (const term of node.terms) {
        if (term.type === "Function") depth += 1;
        else if (term.type === "Token" && term.value === ")" && depth > 0) depth -= 1;
        else if (depth === 0) visit(term);
      }
    } else if (node.type === "Multiplier") {
      visit(node.term);
    } else if (node.type === "Type" || node.type === "Property") {
      if (node.name === "color") {
        found.add("<color>");
        return;
      }
      const key = `${node.type}:${node.name}`;
      if (seen.has(key) || skipped.has(node.name) || node.name.endsWith("()")) return;
      seen.add(key);
      const definition = node.type === "Type" ? lexer.types[node.name] : lexer.properties[node.name];
      if (definition?.syntax) keywordsOf(definition.syntax, seen, found);
    }
    // Functions (`calc(…)`, gradients) are left out: what they take is not a
    // value of the property.
  };
  visit(syntax);
  return found;
}

export function cssValues() {
  const values = {};
  for (const name of Object.keys(lexer.properties).sort()) {
    if (name.startsWith("-") || !lexer.properties[name]?.syntax) continue;
    const keywords = [...keywordsOf(lexer.properties[name].syntax)].sort();
    // Past that it is a list of everything (`grid-area`), which helps nobody.
    values[name] = keywords.length <= 120 ? keywords : [];
  }
  return values;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.writeFileSync(output, `${JSON.stringify(cssValues())}\n`);
  console.log(`Wrote ${path.relative(process.cwd(), output)}`);
}
