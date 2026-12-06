import "server-only";

import { sql, type SQL } from "drizzle-orm";

import { db } from "@/db";
import type { LiveTopic } from "@/lib/live/wire";

/**
 * Who should hear about a live event (docs/29_LIVE_UPDATES_PLAN.md §2.1).
 *
 * Every resolver returns a **superset** of the users who can see the ids,
 * intersected with `candidates` (the users connected to this process), so a
 * notice for nobody costs no query. Telling too many users is harmless —
 * their refetch is permission-checked and finds nothing new — telling too few
 * is the bug. Deleted rows are deliberately not filtered out: the users who
 * could see a document just moved to the Bin are exactly who must hear.
 *
 * These mirror `lib/permissions.ts` (`getDocumentAccess`, folder inheritance
 * and owning groups) loosely, never more narrowly.
 */

type Rows = { user_id: string }[];

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function run(query: SQL): Promise<string[]> {
  const rows = (await db.execute(query)) as unknown as Rows;
  return [...new Set(rows.map((row) => row.user_id))];
}

/** Users who can (or until this change could) see any of `documentIds`. */
export async function documentAudience(
  documentIds: readonly string[],
  candidates?: readonly string[],
): Promise<string[]> {
  if (!documentIds.length || candidates?.length === 0) return [];
  const ids = [...new Set(documentIds)];
  const filter = candidates ? sql`where user_id in ${[...candidates]}` : sql``;
  return run(sql`
    with recursive target as (
      select id, owner_id, folder_id, owning_group_id from documents where id in ${ids}
    ),
    chain as (
      select f.id, f.parent_id, f.owner_id, 0 as depth
      from folders f join target t on f.id = t.folder_id
      union
      select f.id, f.parent_id, f.owner_id, c.depth + 1
      from folders f join chain c on f.id = c.parent_id
      where c.depth < 64
    )
    select distinct user_id from (
      select owner_id as user_id from target
      union select dp.user_id from document_permissions dp where dp.document_id in ${ids}
      union select owner_id from chain
      union select fp.user_id from folder_permissions fp join chain c on fp.folder_id = c.id
      union select gm.user_id from group_members gm join target t on gm.group_id = t.owning_group_id
    ) audience
    ${filter}
  `);
}

/**
 * Users who can see any of `folderIds` or anything beneath them: owners and
 * permission holders along each folder's ancestor chain and through its
 * subtree, plus the owners and direct collaborators of documents inside.
 */
export async function folderAudience(
  folderIds: readonly string[],
  candidates?: readonly string[],
): Promise<string[]> {
  if (!folderIds.length || candidates?.length === 0) return [];
  const ids = [...new Set(folderIds)];
  const filter = candidates ? sql`where user_id in ${[...candidates]}` : sql``;
  return run(sql`
    with recursive up as (
      select id, parent_id, owner_id, 0 as depth from folders where id in ${ids}
      union
      select f.id, f.parent_id, f.owner_id, u.depth + 1
      from folders f join up u on f.id = u.parent_id
      where u.depth < 64
    ),
    down as (
      select id, owner_id, 0 as depth from folders where id in ${ids}
      union
      select f.id, f.owner_id, d.depth + 1
      from folders f join down d on f.parent_id = d.id
      where d.depth < 64
    ),
    nodes as (select id, owner_id from up union select id, owner_id from down)
    select distinct user_id from (
      select owner_id as user_id from nodes
      union select fp.user_id from folder_permissions fp join nodes n on fp.folder_id = n.id
      union select doc.owner_id from documents doc join down d on doc.folder_id = d.id
      union select dp.user_id from document_permissions dp
        join documents doc on doc.id = dp.document_id
        join down d on doc.folder_id = d.id
    ) audience
    ${filter}
  `);
}

/** Owners of `documentIds`: task views are personal (docs/24 §5.4). */
async function documentOwners(documentIds: readonly string[], candidates: readonly string[]) {
  return run(sql`
    select distinct owner_id as user_id from documents
    where id in ${[...new Set(documentIds)]} and owner_id in ${[...candidates]}
  `);
}

/** Owners of the assets or asset folders named by `ids`. */
async function assetOwners(ids: readonly string[], candidates: readonly string[]) {
  const unique = [...new Set(ids)];
  return run(sql`
    select distinct user_id from (
      select owner_id as user_id from assets where id in ${unique}
      union select owner_id from asset_folders where id in ${unique}
    ) owners
    where user_id in ${[...candidates]}
  `);
}

type Resolver = (ids: readonly string[], candidates: readonly string[]) => Promise<string[]>;

/**
 * Topics whose ids identify an audience. Topics missing here (`friends`,
 * `settings`, `public`) reach only explicit `users` or `all`.
 */
const resolvers: Partial<Record<LiveTopic, Resolver>> = {
  docs: documentAudience,
  styles: documentAudience,
  folders: folderAudience,
  tasks: documentOwners,
  assets: assetOwners,
};

export async function resolveLiveAudience(
  topic: LiveTopic,
  ids: readonly string[],
  candidates: readonly string[],
): Promise<string[]> {
  const resolver = resolvers[topic];
  // Every resolvable id is a uuid; anything else would make Postgres reject
  // the whole query, so it is dropped here instead.
  const valid = ids.filter((id) => uuidPattern.test(id));
  if (!resolver || !valid.length || !candidates.length) return [];
  return resolver(valid, candidates);
}
