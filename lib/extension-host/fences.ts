import { extensionManifests } from "@/extensions/manifests";
import { codeLanguages } from "@/lib/code/languages";
import type { ExtensionManifest } from "@/lib/extension-api";
import { visualFenceKind, type VisualKind } from "@/lib/visuals/fence";

/**
 * Which code fences are drawn instead of shown: core's (`svg`, `html render`)
 * and the languages extensions claim (`syntax.fences`). Read mode, Live mode
 * and the language menu all ask here. Built from manifests alone, like
 * `blocks.ts`, so server code can use it.
 */
export type DrawnFence = { owner: null; name: VisualKind } | { owner: string; name: string };

/** Claimed fence languages (lowercase) and their extension; throws on a collision. */
export function buildFenceOwners(manifests: readonly ExtensionManifest[]): ReadonlyMap<string, string> {
  const core = new Set(codeLanguages.flatMap((language) => [language.id, ...language.aliases]));
  const owners = new Map<string, string>();

  for (const manifest of manifests) {
    for (const written of manifest.syntax?.fences ?? []) {
      const name = written.toLowerCase();
      if (core.has(name)) throw new Error(`"${manifest.id}" claims the code language "${written}".`);
      const existing = owners.get(name);
      if (existing) throw new Error(`The fence "${written}" is claimed by both "${existing}" and "${manifest.id}".`);
      owners.set(name, manifest.id);
    }
  }

  return owners;
}

export const extensionFences = buildFenceOwners(extensionManifests);

/** What a fence's info string asks to draw, or null for ordinary code. */
export function drawnFence(info: string): DrawnFence | null {
  const kind = visualFenceKind(info);
  if (kind) return { owner: null, name: kind };
  const name = info.trim().split(/\s+/, 1)[0].toLowerCase();
  const owner = extensionFences.get(name);
  return owner ? { owner, name } : null;
}

/** The same, from the mark `remarkVisualFences` leaves on a fence. */
export function drawnFenceNamed(name: unknown): DrawnFence | null {
  if (name === "svg" || name === "html") return { owner: null, name };
  const owner = typeof name === "string" ? extensionFences.get(name) : undefined;
  return owner ? { owner, name: name as string } : null;
}
