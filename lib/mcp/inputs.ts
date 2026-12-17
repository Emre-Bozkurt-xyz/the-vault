import { z } from "zod";

import { normalizeTagList } from "@/lib/content-metadata";

/** The document a tool works on (`resolveDocumentId` in `workspace-context.ts`). */
export const documentIdInput = z
  .string()
  .trim()
  .min(1)
  .max(2_000)
  .describe("Document id, or its path, e.g. 'Courses/CS101/Todo'.");

/**
 * An agent's tag list as slugs. Each entry is one tag: the app's own tag field
 * separates tags by spaces, so "to read" in a list would otherwise become two.
 */
export function tagsFromList(tags: readonly string[]): string[] {
  return normalizeTagList(tags.map((tag) => tag.trim().replace(/\s+/g, "_")));
}

/** The part of a guide to read (`guideResult` in `guide.ts`). */
export const guideSectionInput = z
  .union([z.string().trim().min(1).max(200), z.array(z.string().trim().min(1).max(200)).min(1).max(20)])
  .optional()
  .describe("Section heading, or several.");
