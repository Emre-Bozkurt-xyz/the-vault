import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";

/**
 * What a tool may do to the user's data. Clients use these to decide when to
 * ask for permission, so they describe the worst case, per the MCP meaning:
 * `destructiveHint: false` is for updates that only add. Everything stays
 * inside the user's Vault, hence never an open world.
 */

/** Only reads. */
export const READS: ToolAnnotations = { readOnlyHint: true, openWorldHint: false };

/** Adds something new and leaves what was there alone. */
export const ADDS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: false,
};

/** Replaces or removes something. Undoable in Vault, but still a change to it. */
export const CHANGES: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  openWorldHint: false,
};
