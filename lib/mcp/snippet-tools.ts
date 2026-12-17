import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { SNIPPET_LIMITS } from "@/lib/config/snippet-limits";
import { applyAnchoredEditsToString } from "@/lib/mcp/document-edits";
import { guideResult } from "@/lib/mcp/guide";
import { guideSectionInput } from "@/lib/mcp/inputs";
import { ADDS, CHANGES, READS } from "@/lib/mcp/annotations";
import { DOCUMENT_NOT_FOUND } from "@/lib/mcp/document-ref";
import { documentIdInput } from "@/lib/mcp/inputs";
import { failure, json, minute, runTool, withBody } from "@/lib/mcp/tool-result";
import { resolveMcpUserId } from "@/lib/mcp/user";
import { loadWorkspaceSnapshot, resolveDocumentId } from "@/lib/mcp/workspace-context";
import { compileSnippetCached } from "@/lib/snippets/cache";
import { getDocumentForUser } from "@/server/documents-data";
import { announceDocumentStylesChanged, announceSnippetsChanged } from "@/server/snippet-events";
import {
  createSnippetForUser,
  getSnippetForUser,
  listDocumentIdsUsingSnippet,
  listDocumentSnippetsForOwner,
  listSnippetsForUser,
  resolveSnippetRefForUser,
  setDocumentSnippetsForOwner,
  updateSnippetForUser,
  type DocumentSnippetAttachment,
} from "@/server/snippets";

/**
 * CSS snippets for agents (docs/15_MCP_INTEGRATION_PLAN.md, "Snippets"): list,
 * read, write and attach the user's own snippets, through the same
 * owner-checked helpers as the Snippets page and the document's snippets
 * panel, and the same live notices. Agents cannot delete a snippet (there is
 * no Bin for snippets); detaching is the undo.
 */

const GUIDE_SLUG = "css-snippets";

const snippetRefInput = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .describe("Snippet name or id.");

const nameInput = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .describe("Short unique name: letters, numbers, spaces, hyphens, underscores (e.g. 'Study notes').");

const descriptionInput = z.string().trim().max(280).describe("One line on what the snippet does.");

const cssInput = z
  .string()
  .max(SNIPPET_LIMITS.maxSourceBytes)
  .describe(
    "The CSS. Start document-wide font, colour, line height and --snip-* variables on `:scope` (the document body), then style blocks with the document classes (`.vault-md-h1`, `.vault-md-p`, `.callout`, …); Vault scopes them to the document. Use light-dark() or a leading `:theme(dark)` for the reader's theme. No url(), @import, @font-face or fixed positioning.",
  );

const OWNER_ONLY =
  "Only the document's owner can see or change its snippets: their CSS is shown to everyone who reads it.";
const SNIPPET_NOT_FOUND = "Snippet not found. Call list_snippets for ids and names.";

/**
 * Resolves the document for a snippet tool: readable (else the generic not
 * found, which never tells an unreadable document from a missing one), then
 * owned.
 */
type ReadableDocument = NonNullable<Awaited<ReturnType<typeof getDocumentForUser>>>;

async function ownedDocument(
  userId: string,
  ref: string,
): Promise<{ error: string } | { document: ReadableDocument }> {
  const document = await getDocumentForUser(userId, await resolveDocumentId(userId, ref));
  if (!document) return { error: DOCUMENT_NOT_FOUND };
  if (document.access.role !== "owner") return { error: OWNER_ONLY };
  return { document };
}

function attachmentView(rows: DocumentSnippetAttachment[]) {
  return rows.map((row) => ({ id: row.snippetId, name: row.name, status: row.status }));
}

/** The documents a snippet styles, with their paths. */
async function documentsUsing(userId: string, snippetId: string) {
  const ids = await listDocumentIdsUsingSnippet(userId, snippetId);
  if (ids.length === 0) return [];
  const byId = new Map((await loadWorkspaceSnapshot(userId)).documents.map((doc) => [doc.id, doc]));
  return ids.flatMap((id) => {
    const doc = byId.get(id);
    return doc ? [{ id, path: doc.path }] : [];
  });
}

export function registerVaultSnippetTools(server: McpServer): void {
  server.registerTool(
    "get_snippet_guide",
    {
      title: "Get the CSS snippet guide",
      description:
        "Read before writing snippet CSS: the classes and variables to use, what CSS is allowed and what is dropped, recipes and examples. Without `section` it opens with the list of sections; 'The class contract' and 'What CSS is allowed' are the ones to start with.",
      annotations: READS,
      inputSchema: {
        section: guideSectionInput,
      },
    },
    async ({ section }) =>
      runTool(() => guideResult(GUIDE_SLUG, section)),
  );

  server.registerTool(
    "list_snippets",
    {
      title: "List CSS snippets",
      description:
        "The user's CSS snippets: stylesheets that restyle the documents they are attached to, for everyone who reads them. With `documentId`, those on that document, in the order they apply.",
      annotations: READS,
      inputSchema: {
        documentId: documentIdInput.optional(),
      },
    },
    async ({ documentId }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);

        if (documentId) {
          const owned = await ownedDocument(userId, documentId);
          if ("error" in owned) return failure(owned.error);
          const attached = await listDocumentSnippetsForOwner(userId, owned.document.id);
          if (!attached) return failure(OWNER_ONLY);
          return json({ snippets: attachmentView(attached) });
        }

        const snippets = await listSnippetsForUser(userId);
        return json({
          snippets: snippets.map((snippet) => ({
            id: snippet.id,
            name: snippet.name,
            ...(snippet.description ? { description: snippet.description } : {}),
            status: snippet.status,
            sourceBytes: snippet.sourceBytes,
            documents: snippet.attachedCount,
            updated: minute(snippet.updatedAt),
          })),
        });
      }),
  );

  server.registerTool(
    "read_snippet",
    {
      title: "Read a CSS snippet",
      description:
        "One snippet: what the compiler dropped and why, the documents it styles, then its CSS. An `invalid` one applies nowhere until fixed.",
      annotations: READS,
      inputSchema: { snippet: snippetRefInput },
    },
    async ({ snippet }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const ref = await resolveSnippetRefForUser(userId, snippet);
        const detail = ref ? await getSnippetForUser(userId, ref.id) : null;
        if (!detail) return failure(SNIPPET_NOT_FOUND);

        // Memoized by source hash, so this is usually a cache hit.
        const compiled = detail.sourceCss ? compileSnippetCached(detail.sourceCss) : null;

        return withBody(
          {
            id: detail.id,
            name: detail.name,
            ...(detail.description ? { description: detail.description } : {}),
            status: detail.status,
            diagnostics: compiled?.diagnostics ?? [],
            documents: await documentsUsing(userId, detail.id),
          },
          detail.sourceCss,
        );
      }),
  );

  server.registerTool(
    "create_snippet",
    {
      title: "Create a CSS snippet",
      description:
        "Create a CSS snippet, and attach it to a document with `attachTo`. Read get_snippet_guide first. The result lists what the compiler found: a `warning` is a dropped rule to fix, an `info` note a rule that will not show in every mode.",
      annotations: ADDS,
      inputSchema: {
        name: nameInput,
        description: descriptionInput.optional(),
        css: cssInput,
        attachTo: documentIdInput
          .optional()
          .describe("Id or path of a document the user owns, to style with it."),
      },
    },
    async ({ name, description, css, attachTo }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);

        // Check the document before creating, so a refused attach leaves nothing behind.
        const target = attachTo ? await ownedDocument(userId, attachTo) : null;
        if (target && "error" in target) return failure(target.error);

        const created = await createSnippetForUser(userId, { name, description, sourceCss: css });
        if (!created.ok) return failure(created.message);
        await announceSnippetsChanged(userId);

        let attached: ReturnType<typeof attachmentView> | undefined;
        let attachError: string | undefined;
        if (target && "document" in target) {
          const documentId = target.document.id;
          const current = (await listDocumentSnippetsForOwner(userId, documentId)) ?? [];
          const result = await setDocumentSnippetsForOwner(userId, documentId, [
            ...current.map((row) => row.snippetId),
            created.data.id,
          ]);
          if (result.ok) {
            attached = attachmentView(result.data.attached);
            await announceDocumentStylesChanged([documentId], { revalidate: true });
          } else {
            attachError = `Created, but not attached: ${result.message}`;
          }
        }

        return json({
          id: created.data.id,
          name,
          status: created.data.status,
          diagnostics: created.data.diagnostics,
          ...(attached ? { documentSnippets: attached } : {}),
          ...(attachError ? { warning: attachError } : {}),
        });
      }),
  );

  server.registerTool(
    "update_snippet",
    {
      title: "Update a CSS snippet",
      description:
        "Change a snippet's name, description or CSS: all of it (`css`) or exact pieces (`edits`, as in edit_document). Every document it is on restyles at once. Returns what the compiler found.",
      annotations: CHANGES,
      inputSchema: {
        snippet: snippetRefInput,
        name: nameInput.optional(),
        description: descriptionInput.nullable().optional().describe("New description; null clears it."),
        css: cssInput.optional().describe("Replace the whole CSS."),
        edits: z
          .array(
            z.object({
              old_string: z.string().min(1).describe("Exact text, found once."),
              new_string: z.string(),
            }),
          )
          .min(1)
          .max(50)
          .optional()
          .describe("Instead of `css`."),
      },
    },
    async ({ snippet, name, description, css, edits }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        if (css !== undefined && edits) return failure("Pass either css or edits, not both.");
        if (name === undefined && description === undefined && css === undefined && !edits) {
          return failure("Nothing to change: pass name, description, css or edits.");
        }

        const ref = await resolveSnippetRefForUser(userId, snippet);
        const current = ref ? await getSnippetForUser(userId, ref.id) : null;
        if (!current) return failure(SNIPPET_NOT_FOUND);

        const sourceCss = edits
          ? applyAnchoredEditsToString(
              current.sourceCss,
              edits.map((edit) => ({ oldString: edit.old_string, newString: edit.new_string })),
            )
          : css;

        const result = await updateSnippetForUser(userId, current.id, { name, description, sourceCss });
        if (!result.ok) return failure(result.message);

        if (sourceCss !== undefined && sourceCss !== current.sourceCss) {
          await announceDocumentStylesChanged(await listDocumentIdsUsingSnippet(userId, current.id));
        }
        await announceSnippetsChanged(userId);

        return json({
          id: current.id,
          name: name ?? current.name,
          status: sourceCss !== undefined ? result.data.status : current.status,
          diagnostics: result.data.diagnostics,
          documents: await documentsUsing(userId, current.id),
        });
      }),
  );

  server.registerTool(
    "set_document_snippets",
    {
      title: "Set a document's CSS snippets",
      description:
        `Set which snippets style a document the user owns, as the full list in the order they apply (later wins; at most ${SNIPPET_LIMITS.maxSnippetsPerDocument}). Ones left out are detached, not deleted.`,
      annotations: CHANGES,
      inputSchema: {
        documentId: documentIdInput,
        snippets: z
          .array(snippetRefInput)
          .max(SNIPPET_LIMITS.maxSnippetsPerDocument),
      },
    },
    async ({ documentId: ref, snippets }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const owned = await ownedDocument(userId, ref);
        if ("error" in owned) return failure(owned.error);
        const documentId = owned.document.id;

        const ids: string[] = [];
        for (const snippet of snippets) {
          const ref = await resolveSnippetRefForUser(userId, snippet);
          if (!ref) return failure(`Snippet "${snippet}" not found. Call list_snippets for ids and names.`);
          ids.push(ref.id);
        }

        const result = await setDocumentSnippetsForOwner(userId, documentId, ids);
        if (!result.ok) return failure(result.message);
        if (result.data.changed) {
          await announceDocumentStylesChanged([documentId], { revalidate: true });
          await announceSnippetsChanged(userId);
        }

        return json({
          changed: result.data.changed,
          snippets: attachmentView(result.data.attached),
        });
      }),
  );
}
