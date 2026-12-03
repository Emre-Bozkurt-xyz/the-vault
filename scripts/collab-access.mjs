/**
 * Who may edit a document over the collaboration socket
 * (docs/28_COLLAB_HARDENING_PLAN.md §2.1). Used when a socket connects
 * (`onAuthenticate`) and again during the session, whenever the web app
 * reports an access change (`vault_collab_access`) and on a periodic backstop,
 * so removed access ends a live session instead of lasting until a reconnect.
 *
 * Plain JS with no app imports: the collab image ships only `scripts/` and
 * node_modules (Dockerfile.collab). Keep the editor rule in agreement with
 * lib/permissions.ts (`canEdit` and the folder/group inheritance it uses).
 */

export const ACCESS_CHANNEL = "vault_collab_access";

/** Close reason prefix the editor treats as final (no retries). */
export const ACCESS_REVOKED = "access-revoked";

/**
 * "ok" when `userId` may edit `documentId` right now, otherwise why not:
 * "deleted" (document gone or in the Bin), "banned" (user missing or under an
 * active ban), "forbidden" (no editor grant).
 *
 * @param {import("postgres").Sql} sql
 * @param {{ documentId: string, userId: string, shareLinkId?: string | null }} input
 * @returns {Promise<"ok" | "deleted" | "banned" | "forbidden">}
 */
export async function checkEditAccess(sql, { documentId, userId, shareLinkId = null }) {
  const [row] = await sql`
    with recursive folder_chain as (
      select f.id, f.parent_id, f.owner_id
      from folders f
      join documents d on d.folder_id = f.id
      where d.id = ${documentId} and f.deleted_at is null
      union all
      select pf.id, pf.parent_id, pf.owner_id
      from folders pf
      join folder_chain fc on fc.parent_id = pf.id
      where pf.deleted_at is null
    )
    select
      (select d.deleted_at is null from documents d where d.id = ${documentId}) as document_live,
      (
        select u.banned_at is null or (u.banned_until is not null and u.banned_until <= now())
        from users u
        where u.id = ${userId}
      ) as user_ok,
      exists (
        select 1
        from documents d
        left join document_permissions dp
          on dp.document_id = d.id
         and dp.user_id = ${userId}
        left join document_share_links dsl
          on dsl.id = ${shareLinkId}
         and dsl.document_id = d.id
        where d.id = ${documentId}
          and d.deleted_at is null
          and (
            d.owner_id = ${userId}
            or dp.role in ('owner', 'editor')
            or (
              dsl.id is not null
              and dsl.enabled = 1
              and dsl.scope = 'members'
              and dsl.role = 'editor'
              and (dsl.expires_at is null or dsl.expires_at > now())
            )
            or exists (
              -- Folder-inherited editor access: the user owns an ancestor folder
              -- or holds an 'editor' folder permission on one. Mirrors
              -- getInheritedFolderRole's editor tier in lib/permissions.ts.
              select 1
              from folder_chain fc
              left join folder_permissions fp
                on fp.folder_id = fc.id and fp.user_id = ${userId}
              where fc.owner_id = ${userId}
                 or fp.role = 'editor'
            )
            or exists (
              -- Group-inherited editor access (Den embed bridge,
              -- docs/DEN_EMBED_BRIDGE.md §C.7): membership in the document's
              -- owning group grants editor, at most. Re-resolved from the DB on
              -- every check; the token's role claim is never trusted. Must stay
              -- in exact agreement with isMemberOfGroup() in lib/permissions.ts:
              -- a group_members row, on a group that is not soft-deleted, whose
              -- service (if any) is not revoked.
              select 1
              from group_members gm
              join groups g on g.id = gm.group_id
              left join services s on s.id = g.service_id
              where gm.group_id = d.owning_group_id
                and gm.user_id = ${userId}
                and g.deleted_at is null
                and (g.service_id is null or s.revoked_at is null)
            )
          )
      ) as can_edit
  `;

  if (!row?.document_live) return "deleted";
  if (!row.user_ok) return "banned";
  return row.can_edit ? "ok" : "forbidden";
}

/**
 * Parses a `vault_collab_access` payload: `{"d": documentId}` re-checks that
 * document's connections, `{"u": userId}` that user's. Anything else is null.
 *
 * @param {string} payload
 * @returns {{ documentId?: string, userId?: string } | null}
 */
export function parseAccessNotice(payload) {
  try {
    const value = JSON.parse(payload);
    if (!value || typeof value !== "object") return null;
    const documentId = typeof value.d === "string" ? value.d : undefined;
    const userId = typeof value.u === "string" ? value.u : undefined;
    return documentId || userId ? { documentId, userId } : null;
  } catch {
    return null;
  }
}

/**
 * Which open connections a notice concerns.
 *
 * @template {{ documentName: string, userId: string }} C
 * @param {C[]} connections
 * @param {{ documentId?: string, userId?: string }} notice
 * @returns {C[]}
 */
export function connectionsForNotice(connections, notice) {
  return connections.filter(
    (connection) =>
      (notice.documentId !== undefined && connection.documentName === notice.documentId) ||
      (notice.userId !== undefined && connection.userId === notice.userId),
  );
}
