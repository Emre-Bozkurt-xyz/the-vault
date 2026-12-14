import { randomUUID } from "node:crypto";

import { compileSnippet } from "../../lib/snippets/compile";
import { sql } from "./db";
import { test as base } from "./fixtures";
import { createUser, deleteUsers } from "./users";

/**
 * Seeding for the CSS snippet specs: snippets compiled by the real compiler
 * and attached to a document, a second user to own documents the worker's
 * user only collaborates on, and that user's "apply author styling" setting.
 * Everything created is removed (or restored) after the test.
 */

type SnippetSeeding = {
  /** The worker user's id (`owner.id`). */
  ownerId: string;
  /**
   * Compiles `css`, stores it as a snippet (of the worker's user unless `ownerId`
   * says otherwise) and attaches it to `documentId`. Returns the snippet id.
   */
  seedSnippet: (input: { documentId: string; css: string; ownerId?: string }) => Promise<string>;
  /** A throwaway second user (cascades their documents and snippets away). */
  seedUser: () => Promise<string>;
  /** A document owned by `ownerId`, shared with the worker's user as `role`. */
  seedSharedDoc: (input: {
    ownerId: string;
    title: string;
    markdown: string;
    role: "viewer" | "editor";
  }) => Promise<string>;
  /** Sets the worker user's `appearance/snippets` setting; restored afterwards. */
  setApplyAuthorStyling: (apply: boolean) => Promise<void>;
};

export const test = base.extend<SnippetSeeding>({
  ownerId: async ({ owner }, provide) => {
    await provide(owner.id);
  },
  seedSnippet: async ({ ownerId }, provide) => {
    const created: string[] = [];
    await provide(async ({ documentId, css, ownerId: snippetOwner }) => {
      const compiled = compileSnippet(css);
      if (!compiled.ok) {
        throw new Error(`Snippet failed to compile: ${JSON.stringify(compiled.diagnostics)}`);
      }
      const [row] = await sql<{ id: string }[]>`
        insert into snippets (owner_id, name, source_css, compiled_css, compiled_hash, status)
        values (${snippetOwner ?? ownerId}, ${`e2e-${randomUUID().slice(0, 8)}`}, ${css},
                ${compiled.css}, ${randomUUID()}, 'ok')
        returning id`;
      created.push(row.id);
      await sql`
        insert into document_snippets (document_id, snippet_id, sort_order)
        values (${documentId}, ${row.id}, 0)`;
      return row.id;
    });
    // Deleting a snippet cascades its attachments.
    if (created.length) await sql`delete from snippets where id in ${sql(created)}`;
  },
  seedUser: async ({}, provide) => {
    const created: string[] = [];
    await provide(async () => {
      const user = await createUser("author", "E2E Snippet Author");
      created.push(user.id);
      return user.id;
    });
    await deleteUsers(created);
  },
  seedSharedDoc: async ({ ownerId: reader }, provide) => {
    const created: string[] = [];
    await provide(async ({ ownerId, title, markdown, role }) => {
      const [row] = await sql<{ id: string }[]>`
        insert into documents (owner_id, title, markdown)
        values (${ownerId}, ${`E2E ${title}`}, ${markdown}) returning id`;
      created.push(row.id);
      await sql`
        insert into document_permissions (document_id, user_id, role)
        values (${row.id}, ${reader}, ${role})`;
      return row.id;
    });
    if (created.length) await sql`delete from documents where id in ${sql(created)}`;
  },
  setApplyAuthorStyling: async ({ ownerId }, provide) => {
    const [before] = await sql<{ value: unknown }[]>`
      select value from user_settings
      where user_id = ${ownerId} and namespace = 'appearance' and key = 'snippets'`;
    let changed = false;
    await provide(async (apply) => {
      changed = true;
      await sql`
        insert into user_settings (user_id, namespace, key, value)
        values (${ownerId}, 'appearance', 'snippets', ${sql.json({ applyAuthorStyling: apply })})
        on conflict (user_id, namespace, key)
        do update set value = ${sql.json({ applyAuthorStyling: apply })}, updated_at = now()`;
    });
    if (!changed) return;
    if (before) {
      await sql`
        update user_settings set value = ${JSON.stringify(before.value)}::jsonb
        where user_id = ${ownerId} and namespace = 'appearance' and key = 'snippets'`;
    } else {
      await sql`
        delete from user_settings
        where user_id = ${ownerId} and namespace = 'appearance' and key = 'snippets'`;
    }
  },
});

export { expect } from "./fixtures";
