import "server-only";

import type { ExtensionStateDeclaration } from "@/lib/extension-api/server";
import { serverExtensions, type ServerExtensionEntry } from "@/extensions/registry.server";

/**
 * Enforces each extension's declared state (`defineServer({ state })`) on every
 * write, so a stored state always has the shape its extension promised
 * (project-knowledge §16, found 2026-09-28: writes were only checked against a
 * generic record). Reads keep their own `safeParse`, since rows written before
 * this check may not match.
 *
 * Matching: a declaration with the exact `key` wins; otherwise a declaration
 * without `key` covers every other key (the calendar keeps one state per block,
 * `calendar:<id>`, under one key-less declaration). No match means the
 * extension never declared that state, and the write is refused.
 */

export type DeclaredStateCheck =
  | { ok: true; version: number }
  | { ok: false; error: string };

export function findStateDeclaration(
  declarations: readonly ExtensionStateDeclaration[],
  stateKey: string,
): ExtensionStateDeclaration | null {
  return (
    declarations.find((declaration) => declaration.key === stateKey) ??
    declarations.find((declaration) => declaration.key === undefined) ??
    null
  );
}

export function checkDeclaredState(
  entry: Pick<ServerExtensionEntry, "manifest" | "server"> | undefined,
  input: { stateKey: string; state: unknown; version?: number },
): DeclaredStateCheck {
  if (!entry) {
    return { ok: false, error: "Unknown extension." };
  }

  const declaration = findStateDeclaration(entry.server?.state ?? [], input.stateKey);

  if (!declaration) {
    return { ok: false, error: `${entry.manifest.id} does not declare a state named "${input.stateKey}".` };
  }

  if (input.version !== undefined && input.version !== declaration.version) {
    return {
      ok: false,
      error: `${entry.manifest.id} state "${input.stateKey}" is version ${declaration.version}, not ${input.version}.`,
    };
  }

  const parsed = declaration.schema.safeParse(input.state);

  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? ` at ${issue.path.join(".")}` : "";
    return {
      ok: false,
      error: `Invalid ${entry.manifest.id} state "${input.stateKey}"${where}: ${issue?.message ?? "does not match its schema"}.`,
    };
  }

  return { ok: true, version: declaration.version };
}

/** `checkDeclaredState` against the installed extensions. */
export function checkInstalledExtensionState(
  extensionId: string,
  input: { stateKey: string; state: unknown; version?: number },
): DeclaredStateCheck {
  return checkDeclaredState(
    serverExtensions.find((entry) => entry.manifest.id === extensionId),
    input,
  );
}
