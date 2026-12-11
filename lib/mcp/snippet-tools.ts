import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { SNIPPET_LIMITS } from "@/lib/config/snippet-limits";
import { applyAnchoredEditsToString } from "@/lib/mcp/document-edits";
import { sliceMarkdownByHeading } from "@/lib/mcp/markdown-slice";
import { failure, json, runTool, text } from "@/lib/mcp/tool-result";
import { resolveMcpUserId } from "@/lib/mcp/user";
import { loadWorkspaceSnapshot } from "@/lib/mcp/workspace-context";
import { compileSnippetCached } from "@/lib/snippets/cache";
import { getRepoDocBySlug } from "@/lib/repo-docs";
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
  .describe("The snippet's id or its name (from list_snippets).");

const documentIdInput = z.string().uuid().describe("The document id.");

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

const NOT_FOUND = "Document not found or you do not have access.";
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
  documentId: string,
): Promise<{ error: string } | { document: ReadableDocument }> {
  const document = await getDocumentForUser(userId, documentId);
  if (!document) return { error: NOT_FOUND };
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
        "Read the CSS snippet guide before writing snippet CSS: the document classes you can target (headings, paragraphs, lists, tables, callouts, embeds, wiki links), the variables, what CSS is allowed and what is dropped, the limits, recipes and a gallery of examples. Pass `section` (a heading, e.g. 'The class contract', 'Callouts', 'What CSS is allowed', 'Examples gallery') to read one part.",
      inputSchema: {
        section: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .optional()
          .describe("Return only the section under this heading (text or slug)."),
      },
    },
    async ({ section }) =>
      runTool(async () => {
        const guide = await getRepoDocBySlug(GUIDE_SLUG);
        if (!guide) return failure("The snippet guide is not available.");
        if (!section) return text(guide.markdown);

        const slice = sliceMarkdownByHeading(guide.markdown, section);
        return slice
          ? text(slice.markdown)
          : failure(`No section "${section}" in the guide. Call get_snippet_guide without a section to read it whole.`);
      }),
  );

  server.registerTool(
    "list_snippets",
    {
      title: "List CSS snippets",
      description:
        "List the current user's CSS snippets (id, name, description, status, size, how many documents use each) and the limits. A snippet is a stylesheet that restyles the body of the documents it is attached to, for everyone who reads them. Pass `documentId` to get only the snippets attached to that document, in the order they apply (only for documents the user owns).",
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
          const attached = await listDocumentSnippetsForOwner(userId, documentId);
          if (!attached) return failure(OWNER_ONLY);
          return json({
            documentId,
            title: owned.document.title,
            snippets: attachmentView(attached),
            maxSnippetsPerDocument: SNIPPET_LIMITS.maxSnippetsPerDocument,
          });
        }

        const snippets = await listSnippetsForUser(userId);
        return json({
          count: snippets.length,
          snippets: snippets.map((snippet) => ({
            id: snippet.id,
            name: snippet.name,
            description: snippet.description,
            status: snippet.status,
            sourceBytes: snippet.sourceBytes,
            attachedCount: snippet.attachedCount,
            updatedAt: snippet.updatedAt,
          })),
          limits: {
            maxSnippets: SNIPPET_LIMITS.maxSnippetsPerUser,
            maxSnippetsPerDocument: SNIPPET_LIMITS.maxSnippetsPerDocument,
            maxSourceBytes: SNIPPET_LIMITS.maxSourceBytes,
          },
        });
      }),
  );

  server.registerTool(
    "read_snippet",
    {
      title: "Read a CSS snippet",
      description:
        "Read one of the user's CSS snippets: its CSS source, status, the compiler's diagnostics (rules it dropped and why; an `invalid` snippet applies nowhere until fixed) and the documents it is attached to.",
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

        return json({
          id: detail.id,
          name: detail.name,
          description: detail.description,
          status: detail.status,
          updatedAt: detail.updatedAt,
          diagnostics: compiled?.diagnostics ?? [],
          documents: await documentsUsing(userId, detail.id),
          css: detail.sourceCss,
        });
      }),
  );

  server.registerTool(
    "create_snippet",
    {
      title: "Create a CSS snippet",
      description:
        "Create a CSS snippet owned by the current user, optionally attaching it to one of their documents (`attachTo`). Read get_snippet_guide first for the classes and allowed CSS. Returns the snippet's id, its status and the compiler's diagnostics: a `warning` is a dropped rule to fix with update_snippet; an `info` note is a rule kept that will not apply in every mode (often Live), so prefer a form that works in both. Attached, it restyles the document for everyone who can read it.",
      inputSchema: {
        name: nameInput,
        description: descriptionInput.optional(),
        css: cssInput,
        attachTo: documentIdInput
          .optional()
          .describe("A document the user owns to attach the new snippet to, after its current snippets."),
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
        if (attachTo) {
          const current = (await listDocumentSnippetsForOwner(userId, attachTo)) ?? [];
          const result = await setDocumentSnippetsForOwner(userId, attachTo, [
            ...current.map((row) => row.snippetId),
            created.data.id,
          ]);
          if (result.ok) {
            attached = attachmentView(result.data.attached);
            await announceDocumentStylesChanged([attachTo], { revalidate: true });
          } else {
            attachError = `Created, but not attached: ${result.message}`;
          }
        }

        return json({
          id: created.data.id,
          name,
          status: created.data.status,
          diagnostics: created.data.diagnostics,
          ...(attached ? { documentId: attachTo, documentSnippets: attached } : {}),
          ...(attachError ? { warning: attachError } : {}),
        });
      }),
  );

  server.registerTool(
    "update_snippet",
    {
      title: "Update a CSS snippet",
      description:
        "Change one of the user's CSS snippets: its name, description, or CSS. Give the CSS either whole (`css`) or as `edits` (exact, unique old_string anchors from read_snippet, as in edit_document). Every document it is attached to restyles at once for its readers. Returns the new status and the compiler's diagnostics.",
      inputSchema: {
        snippet: snippetRefInput,
        name: nameInput.optional(),
        description: descriptionInput.nullable().optional().describe("New description; null clears it."),
        css: cssInput.optional().describe("Replace the whole CSS."),
        edits: z
          .array(
            z.object({
              old_string: z.string().min(1).describe("Exact text to replace; must occur once in the CSS."),
              new_string: z.string().describe("Replacement text."),
            }),
          )
          .min(1)
          .max(50)
          .optional()
          .describe("Anchored replacements in the current CSS, instead of `css`."),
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
        `Set which of the user's snippets style one of their documents, in the order they apply (later ones win ties). Pass the full list: snippets left out are detached (not deleted), an empty list removes all styling. At most ${SNIPPET_LIMITS.maxSnippetsPerDocument}. Only the document's owner can do this. Readers with open tabs see the change at once.`,
      inputSchema: {
        documentId: documentIdInput,
        snippets: z
          .array(snippetRefInput)
          .max(SNIPPET_LIMITS.maxSnippetsPerDocument)
          .describe("Snippet ids or names, in the order they should apply."),
      },
    },
    async ({ documentId, snippets }, extra) =>
      runTool(async () => {
        const userId = resolveMcpUserId(extra);
        const owned = await ownedDocument(userId, documentId);
        if ("error" in owned) return failure(owned.error);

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
          documentId,
          title: owned.document.title,
          changed: result.data.changed,
          snippets: attachmentView(result.data.attached),
        });
      }),
  );
}
