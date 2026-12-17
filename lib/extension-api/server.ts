/**
 * Server half of the extension SDK (`docs/23_EXTENSION_SDK_PLAN.md` §8). Only an
 * extension's `server.ts` may import this; its `import "server-only"` keeps the
 * whole module off the client.
 *
 * Handlers never import `db` or server internals. Everything they may touch
 * arrives on the context the host builds per call, gated by the action's
 * declared permissions.
 */
import type { ZodType } from "zod";

import type {
  ExtensionManifest,
  ExtensionStateRow,
  ExtensionSurface,
  JsonValue,
} from "@/lib/extension-api";
import type { FxRateTable } from "@/lib/fx/table";
import type {
  ExtensionAgentDocumentsApi,
  ExtensionStateValue,
  VaultExtensionAgentAction,
} from "@/lib/extensions/types";

export type { FxRateTable } from "@/lib/fx/table";

export type {
  ExtensionAgentActionContext,
  ExtensionAgentActionResult,
  ExtensionAgentActionScope,
  ExtensionAgentDocumentsApi,
  ExtensionAgentDocumentSummary,
} from "@/lib/extensions/types";

// Core document data an extension may read or write through the documents
// service: the reserved `definition` tag, and the frontmatter serializer that
// escapes metadata exactly as the Properties panel does.
export { definitionTagSlug } from "@/lib/definitions";
export { updateDocumentMetadataFrontmatter } from "@/lib/content-metadata";

/**
 * An action, typed against its manifest: the id must sit in the extension's
 * namespace and every permission must be one the manifest declares. Both were
 * runtime-only checks in the registry; they are now compile errors too.
 */
export type ExtensionAction<
  M extends ExtensionManifest,
  TInput = unknown,
> = Omit<VaultExtensionAgentAction<TInput>, "id" | "permissions"> & {
  id: `${M["id"]}.${string}`;
  permissions?: ReadonlyArray<M["permissions"][number]>;
};

/** One file a piece of extension state uses, and (optionally) which item uses it. */
export type ExtensionAssetUse = { assetId: string; locator?: string };

export type ExtensionStateDeclaration<S extends ExtensionStateValue = ExtensionStateValue> = {
  /** Exact state key; omitted for the extension's default/only state. */
  key?: string;
  version: number;
  schema: ZodType<S>;
  /**
   * The user's files this state uses (asset ids), given state that passed
   * `schema`. Vault asks before anyone bins or deletes a file something still
   * uses, and lists where: this is how state an extension keeps (a sticker's
   * image, say) is found alongside files embedded in the document text.
   * Required, or `noAssetIds`, for extensions with the `asset:read`
   * permission (the contract test checks).
   *
   * Return `{ assetId, locator }` instead of a bare id to make the warning's
   * link reveal the item: `locator` is your own handle for it (a sticker id),
   * handed back to your layer through `useRevealRequest`.
   */
  assetIds?(state: S): readonly (string | ExtensionAssetUse)[];
  /** This state never refers to files: the explicit opt-out from `assetIds`. */
  noAssetIds?: true;
};

/**
 * A state declaration whose `assetIds` sees the schema's own type. Plain
 * object literals work too; this only saves a cast in `assetIds`.
 */
export function defineState<S extends ExtensionStateValue>(
  declaration: ExtensionStateDeclaration<S>,
): ExtensionStateDeclaration {
  return declaration as unknown as ExtensionStateDeclaration;
}

/**
 * What `loadRenderData` may use (plan §8). The host builds it per page; like an
 * action context, it is the only way in.
 */
export type RenderDataContext = {
  document: { id: string | null; markdown: string };
  surface: ExtensionSurface;
  canEdit: boolean;
  /** The viewer's settings for this extension (schema defaults when disabled). */
  settings: Record<string, unknown>;
  /** This extension's prefetched state rows, already visibility-filtered. */
  state: Record<string, ExtensionStateRow>;
  /** Provider-sourced daily FX rates; `date` is `YYYY-MM-DD`, default today. */
  fx: { getTable: (options?: { date?: string }) => Promise<FxRateTable | null> };
  assets: {
    /** The subset of `assetIds` whose asset is public (safe on anonymous surfaces). */
    filterPublic: (assetIds: readonly string[]) => Promise<string[]>;
  };
};

/**
 * Data a page must fetch before render that is not state (plan §8), returned
 * as JSON so it can cross to the client. Return null when this surface needs
 * nothing.
 */
export type LoadRenderData = (
  context: RenderDataContext,
) => Promise<JsonValue | null>;

/** A dated, read-only workspace item supplied by an extension to agenda surfaces. */
export type WorkspaceAgendaEvent = {
  id: string;
  documentId: string;
  documentTitle: string;
  day: string;
  time: string | null;
  text: string;
};

export type LoadWorkspaceAgendaEvents = (context: {
  /** Only this extension's state in documents the acting user owns. */
  rows: Array<{ documentId: string; documentTitle: string; stateKey: string; state: ExtensionStateValue }>;
  from: string;
  to: string;
  /** The viewer's settings for this extension. */
  settings: Record<string, unknown>;
  /**
   * Documents the viewer can open, with their Markdown, as an action's
   * `documents.listWithMarkdown` gives them: for dates written in document
   * text rather than kept in state.
   */
  documents: Pick<ExtensionAgentDocumentsApi, "listWithMarkdown">;
}) => WorkspaceAgendaEvent[] | Promise<WorkspaceAgendaEvent[]>;

/**
 * Checks a fence of this extension's (`syntax.fences`) that an agent just
 * wrote: agents can't see what they draw, so this is how they hear that it
 * will fail. Return a short message for the agent, or null when it draws (or
 * when you can't tell). Called on the server for each new fence a write adds;
 * keep it quick, and never let it throw or hang.
 */
export type CheckFence = (fence: { name: string; source: string }) => Promise<string | null>;

export type ExtensionServerModule = {
  manifestId: string;
  state: readonly ExtensionStateDeclaration[];
  actions: readonly VaultExtensionAgentAction[];
  loadRenderData: LoadRenderData | null;
  loadWorkspaceAgendaEvents: LoadWorkspaceAgendaEvents | null;
  checkFence: CheckFence | null;
  agentGuide: string | null;
};

export function defineServer<const M extends ExtensionManifest>(
  manifest: M,
  server: {
    state?: readonly ExtensionStateDeclaration[];
    actions?: ReadonlyArray<ExtensionAction<M>>;
    loadRenderData?: LoadRenderData;
    loadWorkspaceAgendaEvents?: LoadWorkspaceAgendaEvents;
    checkFence?: CheckFence;
    /**
     * How an agent should combine this extension's actions, in a few lines:
     * which one answers which request, and what to do before writing. Agents
     * get it with the action list when they ask for this extension, so keep
     * what one action does in that action's description.
     */
    agentGuide?: string;
  },
): ExtensionServerModule {
  return {
    manifestId: manifest.id,
    state: server.state ?? [],
    // The action's narrowed id/permission types are a compile-time aid only; at
    // runtime it is exactly the registry's action shape.
    actions: (server.actions ?? []) as unknown as VaultExtensionAgentAction[],
    loadRenderData: server.loadRenderData ?? null,
    loadWorkspaceAgendaEvents: server.loadWorkspaceAgendaEvents ?? null,
    checkFence: server.checkFence ?? null,
    agentGuide: server.agentGuide?.trim() || null,
  };
}

export { parseRecurrence } from "@/lib/tasks/recurrence";
