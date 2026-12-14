/**
 * Copies the libraries extensions run in isolated frames from `node_modules`
 * to `public/vendor/<package>/<version>/`, where those frames load them
 * (`lib/visuals/sandbox-frame.ts`). Such a library is never bundled into Vault:
 * the point is that it does not run in Vault's page.
 *
 * An extension lists them in `extensions/<name>/vendor.json`:
 *   [{ "package": "mermaid", "from": "dist", "files": ["a.mjs", "chunks/a/"] }]
 * A trailing slash takes a folder's `.js` and `.mjs` files. The path carries
 * the version, so browsers may cache the files forever. The output is ignored
 * by git; `npm run dev` and `npm run build` make it.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const extensionsDir = path.join(root, "extensions");
const vendorDir = path.join(root, "public", "vendor");
const wanted = new Set();

for (const entry of fs.readdirSync(extensionsDir, { withFileTypes: true })) {
  const listFile = path.join(extensionsDir, entry.name, "vendor.json");
  if (!entry.isDirectory() || !fs.existsSync(listFile)) continue;

  for (const { package: name, from, files } of JSON.parse(fs.readFileSync(listFile, "utf8"))) {
    const packageDir = path.join(root, "node_modules", name);
    const { version } = JSON.parse(fs.readFileSync(path.join(packageDir, "package.json"), "utf8"));
    const target = path.join(vendorDir, name, version);
    wanted.add(path.relative(vendorDir, target));
    // Written last, so an interrupted copy is done again.
    const done = path.join(target, ".complete");
    if (fs.existsSync(done)) continue;

    fs.rmSync(target, { recursive: true, force: true });
    for (const file of files) {
      const source = path.join(packageDir, from, file);
      const names = file.endsWith("/")
        ? fs.readdirSync(source).filter((child) => /\.m?js$/.test(child)).map((child) => path.join(file, child))
        : [file];
      for (const relative of names) {
        const destination = path.join(target, relative);
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        fs.copyFileSync(path.join(packageDir, from, relative), destination);
      }
    }
    fs.writeFileSync(done, "");
    console.log(`Copied ${name} ${version} to public/vendor.`);
  }
}

// Versions and packages no extension asks for any more.
if (fs.existsSync(vendorDir)) {
  for (const name of fs.readdirSync(vendorDir)) {
    for (const version of fs.readdirSync(path.join(vendorDir, name))) {
      if (!wanted.has(path.join(name, version))) {
        fs.rmSync(path.join(vendorDir, name, version), { recursive: true, force: true });
      }
    }
  }
}
