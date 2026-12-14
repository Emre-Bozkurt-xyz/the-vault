import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

const root = fileURLToPath(new URL("./", import.meta.url));

// Globs must be `**/`-prefixed: setting `exclude` replaces vitest's defaults,
// and a bare `node_modules/**` only matches the root copy — a nested one
// (agent worktrees under .claude/, .next/standalone) would drag in thousands of
// dependency tests.
const exclude = [
  "**/node_modules/**",
  "**/.next/**",
  "**/output/**",
  "**/.claude/**",
  // Root-anchored on purpose: `**/desktop/**` would also hide lib/desktop.
  "desktop/**",
];

/** Directories the walk below never enters (the same trees `exclude` hides). */
const skippedDirectories = new Set(["node_modules", ".next", "output", ".claude", ".git"]);

/**
 * Test files that must run isolated: each in a fresh module graph, as vitest
 * does by default. Everything else shares one module graph per worker
 * (`isolate: false`), which skips re-evaluating the app's import graph for
 * every file and roughly halves `npm test`.
 *
 * Without isolation vitest neither resets module mocks nor re-imports modules
 * between files, so a file goes here when its source uses anything whose effect
 * could outlive it or depend on a fresh import: module mocks (`vi.mock`,
 * `vi.doMock`, `vi.hoisted`, `vi.resetModules`), global or env stubs, fake
 * timers, `process.env` or `globalThis` writes, and every database integration
 * test. The rule is textual and deliberately broad; a false positive only costs
 * that file its share of the speed-up. (`vi.spyOn` needs no isolation: vitest
 * calls `vi.restoreAllMocks()` after every file either way.)
 */
const needsIsolation =
  /\bvi\.(mock|doMock|unmock|doUnmock|hoisted|resetModules|importActual|importMock|stubGlobal|unstubAllGlobals|stubEnv|unstubAllEnvs|useFakeTimers|setSystemTime)\b|\bprocess\.(env|chdir)\b|\bglobalThis\b|\bglobal\.|@vitest-environment\b/;

function isolatedTestFiles(directory = root): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    const relative = path.relative(root, full).split(path.sep).join("/");
    if (entry.isDirectory()) {
      if (skippedDirectories.has(entry.name) || relative === "desktop") continue;
      files.push(...isolatedTestFiles(full));
    } else if (/\.test\.tsx?$/.test(entry.name)) {
      if (
        /\.integration\.test\.tsx?$/.test(entry.name) ||
        needsIsolation.test(fs.readFileSync(full, "utf8"))
      ) {
        // Escaped so a path segment like `[slug]` stays literal in the glob.
        files.push(relative.replace(/[[\]{}()*?!+@]/g, "\\$&"));
      }
    }
  }
  return files;
}

const isolated = isolatedTestFiles();
// Two pools run side by side, so cap each so together they fit the machine's
// physical cores instead of oversubscribing the Vite transform server.
const parallelism = os.availableParallelism();
const maxForks = Math.max(2, Math.min(4, Math.floor(parallelism / 4)));
const maxThreads = Math.max(2, Math.min(6, Math.floor((parallelism * 3) / 8)));

export default defineConfig({
  resolve: {
    // An array, not an object: the first matching entry wins, so the specific
    // server-action stubs must come before the general "@" alias.
    alias: [
      // Server actions client code imports: a build-time RPC stub in the app,
      // a stub here (see the file).
      ...["@/server/extension-actions", "@/server/document-extension-actions"].map(
        (find) => ({
          find,
          replacement: fileURLToPath(
            new URL("./test/stubs/server-actions.ts", import.meta.url),
          ),
        }),
      ),
      { find: "@", replacement: root },
      // Next resolves this guard itself; under vitest server modules run directly.
      {
        find: "server-only",
        replacement: fileURLToPath(
          new URL("./test/stubs/server-only.ts", import.meta.url),
        ),
      },
    ],
  },
  test: {
    // No root `include`: `extends: true` concatenates arrays, so a root one
    // would add every test file to the isolated project too.
    exclude,
    environment: "node",
    // Whether a pool reuses its workers between files is a pool-wide setting
    // (vitest 3 reads it from the root config, per pool type), so each project
    // gets its own pool: `forks`, isolated per file as vitest's default is, and
    // `threads` with workers and their module graph shared between files.
    poolOptions: {
      forks: { isolate: true, maxForks },
      threads: { isolate: false, maxThreads },
    },
    projects: [
      {
        extends: true,
        test: {
          name: "isolated",
          include: isolated,
          pool: "forks",
        },
      },
      {
        extends: true,
        test: {
          name: "shared",
          include: ["**/*.test.ts", "**/*.test.tsx"],
          exclude: isolated,
          pool: "threads",
        },
      },
    ],
  },
});
