// Applies the dependency patches in `patches/` after `npm ci` / `npm install`
// (docs/35_LIVE_BLOCK_ARCHITECTURE_PLAN.md: CodeMirror's gap measurement).
// A production-only install (`npm ci --omit=dev`, the collab image) has no
// patch-package and no CodeMirror use, so it skips. A patch that no longer
// applies fails the install.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
let bin;
try {
  bin = require.resolve("patch-package/dist/index.js");
} catch {
  console.log("apply-patches: patch-package is not installed (production-only install), skipping");
  process.exit(0);
}

execFileSync(process.execPath, [bin, "--error-on-fail"], {
  stdio: "inherit",
  cwd: fileURLToPath(new URL("..", import.meta.url)),
});
