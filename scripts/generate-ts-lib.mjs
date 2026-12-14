/**
 * Writes `lib/code/completion/ts-lib.json`: TypeScript's description of the
 * language's own library (ES2023, without the browser's), joined into one text
 * without its comments, for completion after a dot in JavaScript and TypeScript
 * blocks (`lib/code/typescript.worker.ts`). Run it after updating TypeScript; a
 * test compares the file with a fresh run.
 *
 *   node scripts/generate-ts-lib.mjs
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const output = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../lib/code/completion/ts-lib.json");

export function typescriptLibrary() {
  const ts = require("typescript");
  const folder = path.dirname(require.resolve("typescript"));
  const printer = ts.createPrinter({ removeComments: true });
  const seen = new Set();
  const parts = [];

  const add = (name) => {
    if (seen.has(name)) return;
    seen.add(name);
    const file = ts.createSourceFile(name, fs.readFileSync(path.join(folder, `lib.${name}.d.ts`), "utf8"), ts.ScriptTarget.Latest);
    for (const reference of file.libReferenceDirectives) add(reference.fileName);
    parts.push(
      file.statements
        .map((statement) => printer.printNode(ts.EmitHint.Unspecified, statement, file))
        .join("\n")
        .replace(/^ +/gm, ""),
    );
  };
  add("es2023");
  return { version: ts.version, text: parts.filter(Boolean).join("\n") };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.writeFileSync(output, `${JSON.stringify(typescriptLibrary())}\n`);
  console.log(`Wrote ${path.relative(process.cwd(), output)}`);
}
