"use server";

import { z } from "zod";

import type { TemplateSkeleton } from "@/lib/template-skeleton";
import { requireActiveUser } from "@/server/authz";
import { templateSkeletonsForUser } from "@/server/template-previews-data";

const inputSchema = z.array(z.string().uuid()).max(60);

/**
 * Skeletons for the New document dialog's template cards: id to a shape, for
 * the documents the signed-in user can read. Shapes only, never document text.
 * Anything unreadable, deleted, missing or malformed is simply absent.
 */
export async function templateSkeletonsAction(input: unknown): Promise<Record<string, TemplateSkeleton>> {
  const user = await requireActiveUser();
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return {};
  return templateSkeletonsForUser(user.id, parsed.data);
}
