import ts from "typescript";

import { nodeGlobals } from "@/lib/code/completion/node-globals";
import library from "@/lib/code/completion/ts-lib.json";

/**
 * TypeScript's own answer to "what can follow this dot" for one code block.
 * Runs in a worker (`typescript.worker.ts`) and, in tests, directly. It knows
 * the language's library and Node's globals, and nothing of the rest of the
 * note.
 */
export type TypedMember = { name: string; kind: "function" | "property" | "class" | "variable" };
export type BlockLanguage = "js" | "jsx" | "ts" | "tsx";

const LIBRARY = "/lib.d.ts";
const NODE = "/node.d.ts";
const MAX_MEMBERS = 400;

const options: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2023,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  moduleDetection: ts.ModuleDetectionKind.Force,
  jsx: ts.JsxEmit.Preserve,
  allowJs: true,
  checkJs: true,
  strict: true,
  // So `const xs = []` in a JavaScript block gets its type from what is pushed.
  noImplicitAny: true,
  noLib: true,
  noEmit: true,
};

const libraries: Readonly<Record<string, ts.IScriptSnapshot>> = {
  [LIBRARY]: ts.ScriptSnapshot.fromString(library.text),
  [NODE]: ts.ScriptSnapshot.fromString(nodeGlobals),
};

let block = { file: "/block.ts", text: "", version: 0 };

const service = ts.createLanguageService({
  getCompilationSettings: () => options,
  getScriptFileNames: () => [LIBRARY, NODE, block.file],
  getScriptVersion: (file) => (file === block.file ? String(block.version) : "1"),
  getScriptSnapshot: (file) => libraries[file] ?? (file === block.file ? ts.ScriptSnapshot.fromString(block.text) : undefined),
  getCurrentDirectory: () => "/",
  getDefaultLibFileName: () => LIBRARY,
  fileExists: (file) => file in libraries || file === block.file,
  readFile: (file) => (file === block.file ? block.text : undefined),
});

export function typedMembers(text: string, offset: number, language: BlockLanguage): TypedMember[] {
  const file = `/block.${language}`;
  if (file !== block.file || text !== block.text) block = { file, text, version: block.version + 1 };

  const found = service.getCompletionsAtPosition(file, offset, { includeCompletionsForModuleExports: false });
  if (!found?.isMemberCompletion) return [];
  return found.entries
    .filter(
      (entry) =>
        // `warning`: words from the file, offered when the type isn't known.
        entry.kind !== ts.ScriptElementKind.warning &&
        !entry.kindModifiers?.includes(ts.ScriptElementKindModifier.deprecatedModifier) &&
        // Names that would need brackets.
        /^[\p{ID_Start}$_#][\p{ID_Continue}$]*$/u.test(entry.name),
    )
    .slice(0, MAX_MEMBERS)
    .map((entry) => ({ name: entry.name, kind: kindOf(entry.kind) }));
}

function kindOf(kind: ts.ScriptElementKind): TypedMember["kind"] {
  switch (kind) {
    case ts.ScriptElementKind.memberFunctionElement:
    case ts.ScriptElementKind.functionElement:
    case ts.ScriptElementKind.callSignatureElement:
      return "function";
    case ts.ScriptElementKind.classElement:
      return "class";
    case ts.ScriptElementKind.variableElement:
    case ts.ScriptElementKind.constElement:
      return "variable";
    default:
      return "property";
  }
}
