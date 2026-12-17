import "server-only";

import { z } from "zod";

import type { ExtensionManifest } from "@/lib/extension-api";
import {
  findAgentAction,
  listAgentActions,
  serverExtensionEntries,
  type AgentActionEntry,
} from "@/lib/extension-host/server";
import type {
  ExtensionAgentActionContext,
  ExtensionAgentActionResult,
  ExtensionAgentDocumentContext,
  ExtensionAgentWorkspaceContext,
  ExtensionPermission,
  ExtensionStateValue,
  VaultExtensionAgentAction,
} from "@/lib/extensions/types";
import { getDocumentAccess } from "@/lib/permissions";
import {
  appendMarkdown,
  applyAnchoredEdits,
  insertAtHeading,
} from "@/lib/mcp/document-edits";
import { schemaSignature } from "@/lib/mcp/schema-signature";
import { withLiveDocumentText } from "@/lib/collab-write";
import { getAssetForUser } from "@/server/assets";
import {
  createDocumentForUser,
  findOwnedDocumentByTitleForUser,
  listDocumentsByTagForUser,
  listFolderDocumentsForUser,
  readExtensionDocumentForUser,
  updateExtensionDocumentForUser,
} from "@/server/extension-documents";
import {
  getDocumentForUser,
} from "@/server/documents-data";
import { getFxRateTable } from "@/server/fx-rates";
import {
  deleteDocumentExtensionStateForUser,
  getDocumentExtensionStateForUser,
  listDocumentExtensionStatesForUser,
  listOwnedDocumentExtensionStates,
  upsertDocumentExtensionStateForUser,
} from "@/server/document-extensions";
import { resolveViewerExtensions } from "@/server/extension-runtime";
import { getInstalledExtensionIds } from "@/lib/extension-host/manifests";
import { publishLiveEvent } from "@/server/live-events";
import { getUserExtensionSetting, upsertUserExtensionSettings } from "@/server/user-settings";
import { listAccessibleFoldersForUser } from "@/server/folders-data";
import { collectFolderSubtreeIds, resolveFolderRef } from "@/lib/folder-paths";
import { addTaskToDocument, applyTaskChange, captureTask, getAgentTask, listAgentTasks, runTaskOperation, TaskMovedError } from "@/server/tasks-data";

/**
 * Permissions for which {@link buildDocumentContext} can currently supply a
 * capability surface. An action that declares anything outside this set is
 * rejected at dispatch with a clear error rather than silently handing the
 * handler an undefined surface. Grow this as surfaces land (see docs/16).
 */
const supportedActionPermissions = new Set<ExtensionPermission>([
  "document:read",
  "document:write",
  "document:write-extension-state",
  "asset:read",
]);

/**
 * The installed extensions enabled for a user: those they turned on, or that
 * default to enabled and have no explicit row yet. Mirrors the settings UI's
 * notion of "enabled".
 */
export async function resolveEnabledExtensionsForUser(
  userId: string,
): Promise<ExtensionManifest[]> {
  const { enabledIds } = await resolveViewerExtensions(userId);
  const enabled = new Set(enabledIds);

  return serverExtensionEntries
    .filter(({ manifest }) => enabled.has(manifest.id))
    .map(({ manifest }) => manifest);
}

export type AgentActionDescriptor = {
  id: string;
  title: string;
  description: string;
  scope: VaultExtensionAgentAction["scope"];
  mutates: boolean;
  extensionId: string;
  extensionName: string;
  /** JSON Schema of the action's input, for the model to construct a valid call. */
  inputSchema: unknown;
  /**
   * Present only when discovery was scoped to a document. For document-scoped
   * actions: how many of this extension's state rows exist in that document
   * (0 means the extension has no instance there yet), and whether the action
   * can actually run against it given the user's access.
   */
  documentInstanceCount?: number;
  runnableInDocument?: boolean;
};

/**
 * An installed extension that contributes agent actions but is turned off for
 * the user. Listed so an agent asked for, say, task management can tell the
 * user which extension to enable instead of concluding the capability is
 * missing. Its actions' schemas are withheld until it is enabled.
 */
export type DisabledExtensionSummary = {
  id: string;
  name: string;
  description: string;
  actions: Array<{ id: string; title: string }>;
};

export type AgentActionDiscovery = {
  /** Access summary when scoped to a document, so the model knows what it can do. */
  document?: { id: string; canRead: boolean; canEdit: boolean };
  actions: AgentActionDescriptor[];
  /** The enabled extensions those actions belong to. */
  extensions: Array<{ id: string; name: string; description: string; agentGuide: string | null }>;
  disabledExtensions: DisabledExtensionSummary[];
};

function summarizeDisabledExtensions(
  enabledIds: Set<string>,
): DisabledExtensionSummary[] {
  const byExtension = new Map<string, DisabledExtensionSummary>();

  for (const { action, extension } of listAgentActions()) {
    if (enabledIds.has(extension.id) || action.agent === false) continue;

    const summary = byExtension.get(extension.id) ?? {
      id: extension.id,
      name: extension.name,
      description: extension.description,
      actions: [],
    };
    summary.actions.push({ id: action.id, title: action.title });
    byExtension.set(extension.id, summary);
  }

  return [...byExtension.values()];
}

function describeAction(entry: AgentActionEntry): AgentActionDescriptor {
  const { action, extension } = entry;

  return {
    id: action.id,
    title: action.title,
    description: action.description,
    scope: action.scope,
    mutates: action.mutates ?? false,
    extensionId: extension.id,
    extensionName: extension.name,
    inputSchema: z.toJSONSchema(action.input, { io: "input" }),
  };
}

/**
 * Lists the agent actions available to a user — only those contributed by
 * extensions the user has enabled. This is the discovery surface dispatcher MCP
 * tools point the model at before invoking a specific action. When `documentId`
 * is given, document-scoped actions are annotated with whether the extension has
 * an instance there and whether the action is runnable given the user's access.
 */
export async function listAgentActionsForUser(
  userId: string,
  documentId?: string,
): Promise<AgentActionDiscovery> {
  const enabled = await resolveEnabledExtensionsForUser(userId);
  const enabledIds = new Set(enabled.map((extension) => extension.id));

  const entries = listAgentActions().filter(
      (entry) =>
        enabledIds.has(entry.extension.id) && entry.action.agent !== false,
    );

  const disabledExtensions = summarizeDisabledExtensions(enabledIds);
  const withActions = new Set(entries.map((entry) => entry.extension.id));
  const extensions = serverExtensionEntries
    .filter(({ manifest }) => withActions.has(manifest.id))
    .map(({ manifest, server }) => ({
      id: manifest.id,
      name: manifest.name,
      description: manifest.description,
      agentGuide: server?.agentGuide ?? null,
    }));

  if (!documentId) {
    const actions = entries.map(describeAction);
    return { actions, extensions, disabledExtensions };
  }

  const access = await getDocumentAccess(userId, documentId);
  const stateCounts = new Map<string, number>();

  if (access.canRead) {
    const rows = await listDocumentExtensionStatesForUser({ userId, documentId });
    for (const row of rows) {
      stateCounts.set(
        row.extensionId,
        (stateCounts.get(row.extensionId) ?? 0) + 1,
      );
    }
  }

  const actions = entries.map((entry) => {
    const descriptor = describeAction(entry);
    if (entry.action.scope !== "document") {
      return descriptor;
    }
    const mutates = entry.action.mutates ?? false;
    return {
      ...descriptor,
      documentInstanceCount: stateCounts.get(entry.extension.id) ?? 0,
      runnableInDocument: access.canRead && (!mutates || access.canEdit),
    };
  });

  return {
    document: {
      id: documentId,
      canRead: access.canRead,
      canEdit: access.canEdit,
    },
    actions,
    extensions,
    disabledExtensions,
  };
}

export type RunAgentActionInput = {
  userId: string;
  actionId: string;
  documentId?: string;
  input: unknown;
  /**
   * Who is calling. `agent` (MCP, the default) may not run actions marked
   * `agent: false`; `extension` is an extension's own UI, through
   * `runExtensionActionAction`. Every other check is identical.
   */
  caller?: "agent" | "extension";
};

/**
 * Builds the extension-id-bound, permission-gated state surface. Every method is
 * pre-scoped to `extensionId` and `documentId`, so a handler can only ever reach
 * its own extension's state on the targeted document — enforced here, not by
 * convention.
 */
function buildBoundStateApi(
  userId: string,
  documentId: string,
  extensionId: string,
): ExtensionAgentDocumentContext["state"] {
  return {
    async get(stateKey) {
      const row = await getDocumentExtensionStateForUser({
        userId,
        documentId,
        extensionId,
        stateKey,
      });
      return (row?.state as ExtensionStateValue | undefined) ?? null;
    },
    async set(state, options) {
      await upsertDocumentExtensionStateForUser({
        userId,
        documentId,
        extensionId,
        stateKey: options?.stateKey,
        state: state as Record<string, unknown>,
        version: options?.version,
        visibility: options?.visibility,
      });
    },
    async list() {
      const rows = await listDocumentExtensionStatesForUser({
        userId,
        documentId,
        extensionId,
      });
      return rows.map((row) => ({
        stateKey: row.stateKey,
        state: row.state as ExtensionStateValue,
        visibility: row.visibility,
        version: row.version,
      }));
    },
    async delete(stateKey) {
      await deleteDocumentExtensionStateForUser({
        userId,
        documentId,
        extensionId,
        stateKey,
      });
    },
  };
}

async function buildDocumentContext(
  entry: AgentActionEntry,
  userId: string,
  documentId: string,
): Promise<ExtensionAgentDocumentContext> {
  const { action, extension } = entry;
  const permissions = new Set(action.permissions ?? []);
  const access = await getDocumentAccess(userId, documentId);

  if (!access.canRead) {
    throw new Error("Document not found or you do not have access.");
  }

  if (action.mutates && !access.canEdit) {
    throw new Error("You do not have permission to edit this document.");
  }

  const context: ExtensionAgentDocumentContext = {
    id: documentId,
    canEdit: access.canEdit,
    state: buildBoundStateApi(userId, documentId, extension.id),
  };

  if (permissions.has("document:read") || permissions.has("document:write")) {
    const markdown: NonNullable<ExtensionAgentDocumentContext["markdown"]> = {};

    if (permissions.has("document:read")) {
      markdown.read = async () => {
        const document = await getDocumentForUser(userId, documentId);
        if (!document) {
          throw new Error("Document not found or you do not have access.");
        }
        return document.markdown;
      };
    }

    if (permissions.has("document:write")) {
      // Mutations go through the collab session (conflict-free, same
      // persistence/versioning path as human edits) — never a raw column write.
      markdown.append = async (md) => {
        const { markdown: next } = await withLiveDocumentText(
          userId,
          documentId,
          (ytext) => appendMarkdown(ytext, md),
        );
        return { length: next.length };
      };
      markdown.insertAtHeading = async (heading, md, position) => {
        let inserted = false;
        await withLiveDocumentText(userId, documentId, (ytext) => {
          inserted = insertAtHeading(ytext, heading, md, position ?? "section_end");
        });
        return { inserted };
      };
      markdown.edit = async (edits) => {
        let applied = 0;
        await withLiveDocumentText(userId, documentId, (ytext) => {
          applied = applyAnchoredEdits(ytext, edits);
        });
        return { applied };
      };
    }

    context.markdown = markdown;
  }

  if (permissions.has("asset:read")) {
    context.assets = {
      async get(assetId) {
        try {
          const asset = await getAssetForUser(userId, assetId);
          return {
            id: asset.id,
            kind: asset.kind,
            displayName: asset.displayName,
            mimeType: asset.mimeType,
            visibility: asset.visibility,
          };
        } catch {
          // getAssetForUser throws when the asset isn't the user's ready asset.
          return null;
        }
      },
    };
  }

  return context;
}

/**
 * Builds the workspace surface for a `scope: "workspace"` action: a cross-document,
 * owner-scoped, extension-bound state reader. Present only with `document:read`.
 */
function buildWorkspaceContext(
  entry: AgentActionEntry,
  userId: string,
): ExtensionAgentWorkspaceContext {
  const permissions = new Set(entry.action.permissions ?? []);
  const context: ExtensionAgentWorkspaceContext = {};

  if (permissions.has("document:read")) {
    context.state = {
      async listAcrossDocuments() {
        const rows = await listOwnedDocumentExtensionStates({
          userId,
          extensionId: entry.extension.id,
        });
        return rows.map((row) => ({
          documentId: row.documentId,
          documentTitle: row.documentTitle,
          stateKey: row.stateKey,
          state: row.state as ExtensionStateValue,
          visibility: row.visibility,
          version: row.version,
        }));
      },
    };
  }

  return context;
}

/**
 * `updateSettings` for an action: the acting user's own settings for the
 * action's extension, merged and validated by its manifest schema, then
 * announced to the user's open tabs like a save from the settings modal.
 */
async function updateOwnExtensionSettings(
  userId: string,
  extension: ExtensionManifest,
  patch: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const schema = extension.settings?.schema;
  if (!schema) throw new Error(`"${extension.name}" has no settings.`);
  const allowedExtensionIds = getInstalledExtensionIds();
  const existing = await getUserExtensionSetting({ userId, extensionId: extension.id, allowedExtensionIds });
  const current = (existing?.settings as Record<string, unknown> | undefined) ?? {};
  const settings = schema.parse({ ...(extension.settings?.defaults ?? {}), ...current, ...patch });

  await upsertUserExtensionSettings({
    userId,
    extensionId: extension.id,
    enabled: existing?.enabled ?? extension.defaultEnabled ?? false,
    settings,
    version: extension.version,
    allowedExtensionIds,
  });
  await publishLiveEvent({ topic: "settings", ids: [`extensions/${extension.id}`], users: [userId] });
  return settings;
}

/**
 * Resolves, authorizes, validates, and runs an agent action. Framework-agnostic:
 * MCP tools, server actions, and a future cowork UI all call through here.
 */
export async function runAgentActionForUser({
  userId,
  actionId,
  documentId,
  input,
  caller = "agent",
}: RunAgentActionInput): Promise<ExtensionAgentActionResult> {
  const entry = findAgentAction(actionId);

  // A UI-only action is reported to agents exactly like one that does not exist.
  if (!entry || (caller === "agent" && entry.action.agent === false)) {
    throw new Error(
      `Unknown agent action: ${actionId}. Call list_extension_actions for the available ids.`,
    );
  }

  const enabled = await resolveEnabledExtensionsForUser(userId);
  if (!enabled.some((extension) => extension.id === entry.extension.id)) {
    throw new Error(
      `The "${entry.extension.name}" extension is not enabled for your account. Ask the user to turn it on in Settings → Extensions.`,
    );
  }

  for (const permission of entry.action.permissions ?? []) {
    if (!supportedActionPermissions.has(permission)) {
      throw new Error(
        `Action "${actionId}" requires the unsupported capability "${permission}".`,
      );
    }
  }

  const parsedResult = entry.action.input.safeParse(input ?? {});

  if (!parsedResult.success) {
    // A readable, path-qualified message the model can act on, rather than a
    // raw issue array.
    throw new Error(
      `Invalid input for ${actionId}:\n${z.prettifyError(parsedResult.error)}${
        caller === "agent"
          ? `\nExpected input: ${schemaSignature(z.toJSONSchema(entry.action.input, { io: "input" }))}`
          : ""
      }`,
    );
  }

  const parsedInput = parsedResult.data;

  let fxTable: Awaited<ReturnType<typeof getFxRateTable>> | undefined;

  const actionPermissions = new Set(entry.action.permissions ?? []);
  const viewer = await resolveViewerExtensions(userId);
  const context: ExtensionAgentActionContext = {
    user: { id: userId },
    settings: viewer.settings[entry.extension.id] ?? {},
    fx: {
      // Memoized per call so an action reading rates twice makes one request.
      getTable: async () => {
        fxTable ??= await getFxRateTable();
        return fxTable;
      },
    },
  };

  if (entry.action.mutates && entry.extension.settings?.schema) {
    context.updateSettings = (patch) => updateOwnExtensionSettings(userId, entry.extension, patch);
  }

  // Document services. Gated like every other capability: listing needs
  // `document:read`; finding your own documents to reuse and creating new ones
  // are document writes.
  if (actionPermissions.has("document:read")) {
    context.documents = {
      listByTag: (tagSlug) => listDocumentsByTagForUser(userId, tagSlug),
      listWithMarkdown: (options) =>
        listFolderDocumentsForUser(userId, options?.folder || undefined, options?.recursive ?? true),
      read: (targetId) => readExtensionDocumentForUser(userId, targetId),
      ...(actionPermissions.has("document:write")
        ? {
            findOwnedByTitle: (title) => findOwnedDocumentByTitleForUser(userId, title),
            create: (documentInput) => createDocumentForUser(userId, documentInput),
            update: (targetId, update) => updateExtensionDocumentForUser(userId, targetId, update),
          }
        : {}),
    };
    context.tasks = {
      list: async ({ folder, recursive, ...options }) => {
        // Tasks carry their document's folder path so same-titled notes in
        // different folders (two "Todo"s under different courses) stay apart.
        const folders = await listAccessibleFoldersForUser(userId);
        let folderIds: string[] | undefined;
        if (folder) {
          const resolved = resolveFolderRef(folders, folder);
          if (!resolved.ok) throw new Error(resolved.error);
          folderIds = recursive === false
            ? [resolved.folder.id]
            : collectFolderSubtreeIds(folders, resolved.folder.id);
        }
        const folderPaths = new Map(folders.map((entry) => [entry.id, entry.path]));
        const rows = await listAgentTasks(userId, { ...options, folderIds });
        return rows.map(({ folderId, ...row }) => {
          const folderPath = folderId ? (folderPaths.get(folderId) ?? null) : null;
          return { ...row, folderPath, path: folderPath ? `${folderPath}/${row.documentTitle}` : row.documentTitle };
        });
      },
      ...(actionPermissions.has("document:write") ? {
        add: async ({ text, today, documentId: targetId, documentTitle }) => {
          // An id is unambiguous; a title may match several documents in
          // different folders, in which case the first match wins.
          const target = targetId
            ? (await getDocumentAccess(userId, targetId)).role === "owner"
              ? { documentId: targetId }
              : null
            : documentTitle
              ? await findOwnedDocumentByTitleForUser(userId, documentTitle)
              : null;
          if (targetId && !target) throw new Error("That document was not found or is not yours.");
          if (documentTitle && !target) throw new Error(`No owned document titled "${documentTitle}" was found.`);
          const captured = target
            ? await addTaskToDocument(userId, target.documentId, { text, today })
            : await captureTask(userId, { text, today });
          if (!captured) throw new Error("Task text is empty.");
          return { documentId: captured.documentId, line: captured.lineIndex,
            rawLine: captured.line, text: captured.text, dueDay: captured.due?.day ?? null };
        },
        change: async ({ documentId, ordinal, today, change }) => {
          const task = await getAgentTask(userId, documentId, ordinal);
          if (!task) throw new TaskMovedError();
          await applyTaskChange(userId, { documentId, line: task.line, rawLine: task.rawLine, change, today });
        },
        remove: async ({ documentId, ordinal, today }) => {
          const task = await getAgentTask(userId, documentId, ordinal);
          if (!task) throw new TaskMovedError();
          await runTaskOperation(userId, {
            today,
            items: [{ documentId, line: task.line, rawLine: task.rawLine }],
            operation: { kind: "delete" },
          });
        },
        move: async ({ documentId, ordinal, today, targetDocumentId }) => {
          const task = await getAgentTask(userId, documentId, ordinal);
          if (!task) throw new TaskMovedError();
          const result = await runTaskOperation(userId, {
            today,
            items: [{ documentId, line: task.line, rawLine: task.rawLine }],
            operation: { kind: "move", targetDocumentId },
          });
          return { targetTitle: result.targetTitle };
        },
      } : {}),
    };
  }

  if (entry.action.scope === "document") {
    if (!documentId) {
      throw new Error(`Action "${actionId}" requires a documentId.`);
    }
    context.document = await buildDocumentContext(entry, userId, documentId);
  } else {
    context.workspace = buildWorkspaceContext(entry, userId);
  }

  const result = await entry.action.handler(parsedInput, context);

  if (entry.action.output) {
    // Surface a bad handler return as a clear error rather than shipping
    // an off-contract payload to the model.
    const parsed = entry.action.output.safeParse(result.data);
    if (!parsed.success) {
      throw new Error(
        `Action "${actionId}" returned data that does not match its output schema.`,
      );
    }
    return { ...result, data: parsed.data };
  }

  return result;
}
