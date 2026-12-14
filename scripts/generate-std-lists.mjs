/**
 * Writes `lib/code/completion/std/<language>.json`: standard-library names for
 * completion in code blocks (docs/37_CODE_COMPLETION_PLAN.md step 5). They come
 * from the images Run executes in (`runner/images/`), so a suggestion is
 * something Run accepts. Names and short signatures only, no documentation.
 *
 *   node scripts/generate-std-lists.mjs [python] [javascript] [java] [haskell] [c] [cpp]
 *
 * Needs Docker, and the network for C and C++. Run it by hand after changing a
 * runner image, and commit what it writes.
 *
 * C and C++ names start from LLVM's symbol map (Apache-2.0 WITH LLVM-exception),
 * which knows each name's header; GCC then decides which of them exist.
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const output = path.resolve(here, "../lib/code/completion/std");
const asked = process.argv.slice(2);
const MAX_OUTPUT = 256 * 1024 * 1024;

/**
 * Runs a shell command in an image, without network, with `folder`'s files in
 * /tmp/in. They travel through stdin rather than a mount, which Docker Desktop
 * does not always allow.
 */
function inImage(image, folder, command) {
  const files = execFileSync("tar", ["-cf", "-", "-C", folder, "."], { maxBuffer: MAX_OUTPUT });
  const script = `mkdir -p /tmp/in && cd /tmp/in && tar -xf - && ${command}`;
  const result = spawnSync("docker", ["run", "--rm", "-i", "--network", "none", image, "sh", "-c", script], {
    input: files,
    encoding: "utf8",
    maxBuffer: MAX_OUTPUT,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${image}: ${result.stderr.slice(0, 2000)}`);
  return result.stdout;
}

const lists = path.join(here, "std-lists");
const makers = {
  python: () => JSON.parse(inImage("python:3.12-slim", lists, "python3 python.py")),
  javascript: () => JSON.parse(inImage("node:22-slim", lists, "node node.mjs")),
  java: () => JSON.parse(inImage("eclipse-temurin:21-jdk", lists, "java Dump.java")),
  haskell,
  c: () => cFamily("c"),
  cpp: () => cFamily("cpp"),
};

// --- Haskell -----------------------------------------------------------------

const haskellModules = `Prelude Control.Applicative Control.Concurrent Control.Concurrent.MVar Control.Exception Control.Monad
Data.Bifunctor Data.Bits Data.Char Data.Either Data.Foldable Data.Function Data.Functor Data.IORef Data.Int Data.Kind Data.List
Data.List.NonEmpty Data.Maybe Data.Monoid Data.Ord Data.Proxy Data.Ratio Data.Semigroup Data.String Data.Traversable Data.Tuple
Data.Void Data.Word Debug.Trace Numeric System.Environment System.Exit System.IO Text.Printf Text.Read
Data.Map Data.Map.Strict Data.Set Data.IntMap Data.Sequence Data.Array Control.Monad.State Data.Text`.split(/\s+/);

function haskell() {
  const marker = "@@module ";
  const script = haskellModules.flatMap((name) => [`putStrLn "${marker}${name}"`, `:browse ${name}`]).join("\n");
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "std-lists-"));
  fs.writeFileSync(path.join(folder, "script.ghci"), `${script}\n`);
  // A module that isn't installed is an error message, not a failure.
  const browsed = inImage("haskell:9.6", folder, "ghci -v0 -ignore-dot-ghci < script.ghci 2>/dev/null; true");
  const version = inImage("haskell:9.6", folder, "ghc --numeric-version").trim();
  fs.rmSync(folder, { recursive: true, force: true });
  const members = {};

  for (const part of browsed.split(marker).slice(1)) {
    const name = part.slice(0, part.search(/\r?\n/)).trim();
    const entries = new Map();
    const add = (kind, label, detail) => {
      // Some come as `base-4.18.3.0:Data.OldList.sort`.
      const plain = label.replace(/^.*\.(?=[^.]+$)/, "");
      if (/^[A-Za-z_][\w']*$/.test(plain) && !entries.has(plain)) entries.set(plain, detail && detail.length <= 70 ? [kind, plain, detail] : [kind, plain]);
    };
    // A type that does not fit its line goes on in the next ones, indented. So
    // are a class's methods, which start a name of their own.
    const lines = part.split(/\r?\n/).slice(1).reduce((joined, line) => {
      if (line.includes("{-#")) return joined;
      const goesOn = /^\s{2,}\S/.test(line) && !/^\s+(?:[\w.:'-]+(?:, [\w.:', -]+)?|\([^\s\w]+\)(?:, .*)?) ::/.test(line);
      if (goesOn && joined.length > 0) joined[joined.length - 1] += ` ${line.trim()}`;
      else joined.push(line);
      return joined;
    }, []);
    for (const line of lines) {
      const value = /^\s*([\w.:'-]*[\w'])(?:,\s*[\w.:', -]+)?\s+::\s+(.*)$/.exec(line);
      if (value) {
        // Kept by the library only to say that it is gone.
        if (/TypeError\.Whoops/.test(line)) continue;
        add("f", value[1], value[2].replace(/\b[a-z][\w-]*-[\d.]+:/g, "").replace(/\b(?:[A-Z][\w-]*\.)+(?=[A-Za-z])/g, ""));
        continue;
      }
      const type = /^(?:data|newtype|type|class)\s+(?:.*=>\s*)?([\w.:'-]+)(.*)$/.exec(line);
      if (!type || /^type role/.test(line)) continue;
      add("c", type[1]);
      if (!line.startsWith("type")) {
        for (const alternative of (type[2].split(" = ")[1] ?? "").split(" | ")) add("v", /^\s*([A-Z][\w.']*)/.exec(alternative)?.[1] ?? "");
      }
    }
    if (entries.size > 0) members[name] = [...entries.values()].sort((a, b) => (a[1] < b[1] ? -1 : 1));
  }
  return { source: `GHC ${version}`, globals: [], members };
}

// --- C and C++ ---------------------------------------------------------------

const symbolMaps = "https://raw.githubusercontent.com/llvm/llvm-project/llvmorg-21.1.0/clang/lib/Tooling/Inclusions/Stdlib";
const compilers = {
  c: { map: "CSymbolMap.inc", command: ["gcc", "-std=gnu17", "-x", "c"], source: "GCC 14, C17" },
  cpp: { map: "StdSymbolMap.inc", command: ["g++", "-std=gnu++20", "-x", "c++"], source: "GCC 14, C++20" },
};

function cFamily(language) {
  const { map, command, source } = compilers[language];
  // The second map has the names several headers provide (`size_t`, `std::move`).
  const text = [map, "StdSpecialSymbolMap.inc"]
    .map((file) => execFileSync("curl", ["-sfL", `${symbolMaps}/${file}`], { encoding: "utf8", maxBuffer: MAX_OUTPUT }))
    .join("\n");
  const symbols = Array.from(text.matchAll(/^SYMBOL\((\w+), ([\w:]+), <([\w./]+)>\)/gm), ([, name, scope, header]) => ({
    name,
    scope: scope === "None" ? "" : scope,
    header,
  })).filter(({ scope, header }) => language === "cpp" || (!scope.startsWith("std") && header.endsWith(".h")));
  // Macros of a header the map leaves out.
  if (language === "c") symbols.push(...["bool", "true", "false"].map((name) => ({ name, scope: "", header: "stdbool.h" })), { name: "va_list", scope: "", header: "stdarg.h" });
  // Names LLVM leaves out because two headers have different ones.
  if (language === "cpp") symbols.push({ name: "move", scope: "std::", header: "utility" }, { name: "remove", scope: "std::", header: "algorithm" }, { name: "get", scope: "std::", header: "tuple" });
  const headers = [...new Set(symbols.map((symbol) => symbol.header))].filter((header) => language === "c" || !header.endsWith(".h"));
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "std-lists-"));
  // One program per header, one symbol per line: the lines GCC complains about are names it doesn't have.
  const checks = headers.map((header, index) => {
    const own = symbols.filter((symbol) => symbol.header === header);
    const marked = (at, line) => `#line ${at + 1} "check"\n${line}`;
    const use = ({ name, scope }, at) =>
      scope
        ? marked(at, `namespace exists${at} { using ${scope}${name}; }`)
        : `#ifndef ${name}\n${marked(at, language === "c" ? `typedef __typeof__(${name}) exists${at};` : `using ::${name};`)}\n#endif`;
    const asType = ({ name, scope }, at) => marked(at, `typedef ${scope}${name} type${at};`);
    for (const [kind, line] of [["exists", use], ["type", asType]]) {
      const body = own.map(line).join("\n");
      fs.writeFileSync(path.join(folder, `${index}.${kind}`), `#include <${header}>\n${body}\n`);
    }
    return own;
  });
  fs.writeFileSync(
    path.join(folder, "run.sh"),
    `for f in *.exists *.type; do echo "@@file $f"; LC_ALL=C ${command.join(" ")} -fsyntax-only -fmax-errors=0 -w -fno-diagnostics-show-caret -fdiagnostics-color=never "$f" 2>&1; done\nexit 0\n`,
  );
  const report = inImage("gcc:14", folder, "sh run.sh");
  fs.rmSync(folder, { recursive: true, force: true });

  const complaints = new Map();
  for (const part of report.split("@@file ").slice(1)) {
    const lines = part.split("\n");
    const found = new Map();
    for (const line of lines.slice(1)) {
      const match = /^check:(\d+):(?:\d+:)? (?:fatal )?error: (.*)$/.exec(line);
      if (match && !found.has(Number(match[1]))) found.set(Number(match[1]), match[2]);
      else if (/fatal error/.test(line)) found.set(0, line);
    }
    complaints.set(lines[0].trim(), found);
  }

  const globals = new Map();
  const members = new Map();
  checks.forEach((own, index) => {
    const missing = complaints.get(`${index}.exists`);
    const notTypes = complaints.get(`${index}.type`);
    if (!missing || missing.has(0)) return;
    own.forEach(({ name, scope, header }, at) => {
      if (missing.has(at + 1) || name.startsWith("_")) return;
      const complaint = notTypes?.get(at + 1);
      // A class template used bare is an error, but one that says it is a type.
      const isType = !complaint || /declared 'auto'|without an argument list|template argument|missing template|expects? .*template/.test(complaint);
      const kind = isType ? "c" : /^[A-Z][A-Z0-9_]+$/.test(name) ? "v" : "f";
      const key = scope.replace(/::$/, "");
      const list = key ? (members.get(key) ?? members.set(key, new Map()).get(key)) : globals;
      // The first header listed is the one to include.
      if (!list.has(name)) list.set(name, [kind, name, header]);
    });
  });
  const sorted = (list) => [...list.values()].sort((a, b) => (a[1] < b[1] ? -1 : 1));
  return {
    source,
    headers: headers.filter((_, index) => !complaints.get(`${index}.exists`)?.has(0)).sort(),
    globals: sorted(globals),
    members: Object.fromEntries([...members].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, list]) => [key, sorted(list)])),
  };
}

// --- Writing -----------------------------------------------------------------

for (const [language, make] of Object.entries(makers)) {
  if (asked.length > 0 && !asked.includes(language)) continue;
  const library = make();
  // One member list per line: a readable diff when an image changes.
  const { members, ...rest } = library;
  const body = Object.entries(members).map(([name, entries]) => `${JSON.stringify(name)}:${JSON.stringify(entries)}`);
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(path.join(output, `${language}.json`), `${JSON.stringify(rest).slice(0, -1)},"members":{\n${body.join(",\n")}\n}}\n`);
  const count = library.globals.length + Object.values(members).reduce((sum, entries) => sum + entries.length, 0);
  console.log(`${language}: ${library.source}, ${count} names`);
}
