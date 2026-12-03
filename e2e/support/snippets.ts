import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import postgres from "postgres";

import { compileSnippet } from "../../lib/snippets/compile";
import { test as base } from "./fixtures";

/**
 * Seeding for the CSS snippet specs: snippets compiled by the real compiler
 * and attached to a document, a second user to own documents the dev owner
 * only collaborates on, and the dev owner's "apply author styling" setting.
 * Everything created is removed (or restored) after the test.
 */

function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const env = readFileSync(".env.local", "utf8");
  const line = env.split(/\r?\n/).find((entry) => entry.startsWith("DATABASE_URL="));
  if (!line) throw new Error("DATABASE_URL is not set and not in .env.local");
  return line.slice("DATABASE_URL=".length).trim().replace(/^"|"$/g, "");
}

const sql = postgres(databaseUrl(), { max: 2, onnotice: () => {} });

async function devOwnerId() {
  const [row] = await sql<{ id: string }[]>`select id from users where email = 'dev.owner@vault.local' limit 1`;
  if (!row) throw new Error("No dev owner yet: the global setup signs in with dev login, which creates it.");
  return row.id;
}

type SnippetSeeding = {
  /** The dev owner's user id. */
  ownerId: string;
  /**
   * Compiles `css`, stores it as a snippet (of the dev owner unless `ownerId`
   * says otherwise) and attaches it to `documentId`. Returns the snippet id.
   */
  seedSnippet: (input: { documentId: string; css: string; ownerId?: string }) => Promise<string>;
  /** A throwaway second user (cascades their documents and snippets away). */
  seedUser: () => Promise<string>;
  /** A document owned by `ownerId`, shared with the dev owner as `role`. */
  seedSharedDoc: (input: {
    ownerId: string;
    title: string;
    markdown: string;
    role: "viewer" | "editor";
  }) => Promise<string>;
  /** Sets the dev owner's `appearance/snippets` setting; restored afterwards. */
  setApplyAuthorStyling: (apply: boolean) => Promise<void>;
};

export const test = base.extend<SnippetSeeding>({
  ownerId: async ({}, provide) => {
    await provide(await devOwnerId());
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
      const [row] = await sql<{ id: string }[]>`
        insert into users (name, email, username)
        values ('E2E Snippet Author', ${`e2e-snippets-${randomUUID().slice(0, 8)}@vault.local`}, null)
        returning id`;
      created.push(row.id);
      return row.id;
    });
    if (created.length) {
      await sql`delete from documents where owner_id in ${sql(created)}`;
      await sql`delete from users where id in ${sql(created)}`;
    }
  },
  seedSharedDoc: async ({ ownerId: devOwner }, provide) => {
    const created: string[] = [];
    await provide(async ({ ownerId, title, markdown, role }) => {
      const [row] = await sql<{ id: string }[]>`
        insert into documents (owner_id, title, markdown)
        values (${ownerId}, ${`E2E ${title}`}, ${markdown}) returning id`;
      created.push(row.id);
      await sql`
        insert into document_permissions (document_id, user_id, role)
        values (${row.id}, ${devOwner}, ${role})`;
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
