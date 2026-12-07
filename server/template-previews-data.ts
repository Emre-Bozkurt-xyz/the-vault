/**
 * Template-card skeletons for the New document dialog
 * (docs/31_FOLDER_TEMPLATES_PLAN.md §3 "Thumbnails"). Takes a `userId` and
 * trusts it, so this module must never get a `"use server"` directive; the
 * action in `server/template-previews.ts` authenticates first.
 */

import "server-only";

import { and, inArray, isNull, sql } from "drizzle-orm";

import { db } from "@/db";
import { documents } from "@/db/schema";
import { getDocumentAccess } from "@/lib/permissions";
import { SKELETON_SOURCE_CHARS, templateSkeleton, type TemplateSkeleton } from "@/lib/template-skeleton";

/**
 * Skeletons (shapes only, never text) for the live documents among
 * `documentIds` that `userId` can read. An unreadable, deleted or missing id is
 * simply absent, so the result never reveals that a document exists.
 */
export async function templateSkeletonsForUser(
  userId: string,
  documentIds: string[],
): Promise<Record<string, TemplateSkeleton>> {
  const ids = [...new Set(documentIds)];
  if (ids.length === 0) return {};

  const readable = (
    await Promise.all(ids.map(async (id) => ((await getDocumentAccess(userId, id)).canRead ? id : null)))
  ).filter((id): id is string => id !== null);
  if (readable.length === 0) return {};

  // Only the first lines matter, so the database trims the Markdown.
  const rows = await db
    .select({ id: documents.id, head: sql<string>`left(${documents.markdown}, ${SKELETON_SOURCE_CHARS})` })
    .from(documents)
    .where(and(inArray(documents.id, readable), isNull(documents.deletedAt)));

  return Object.fromEntries(rows.map((row) => [row.id, templateSkeleton(row.head)]));
}
