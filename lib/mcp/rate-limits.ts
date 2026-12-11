import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";

import { findAgentAction } from "@/lib/extension-host/server";
import { logMcpEvent } from "@/lib/mcp/log";
import { recordMcpCall, type McpCallKind } from "@/lib/mcp/usage";
import { checkRateLimit } from "@/lib/rate-limit";

/**
 * Per-grant rate limits for MCP tool calls (docs/15 Phase 4).
 *
 * A grant is one OAuth client acting for one user. Access tokens rotate every
 * hour, so the budget is keyed by `clientId + userId` rather than by the token
 * itself; a refresh must not hand the client a fresh budget.
 *
 * - Every `tools/call` spends from `MCP_RATE_LIMITS.all`.
 * - Calls that change data also spend from the stricter `.write` budget. Each
 *   write opens a collaboration connection and snapshots an `assistant`
 *   version (kept to the newest 30 per document), so 30 writes a minute keeps
 *   a runaway loop from flushing a document's whole assistant history in under
 *   a minute while leaving a normal editing session untouched.
 * - `read_asset` also spends from `.image`: it reads a whole file from storage
 *   and re-encodes it, and each answer is large.
 *
 * Discovery (`initialize`, `tools/list`, notifications) is never limited.
 */
export const MCP_RATE_LIMITS = {
  all: { limit: 120, windowMs: 60_000 },
  write: { limit: 30, windowMs: 60_000 },
  image: { limit: 30, windowMs: 60_000 },
} as const;

/** Read tools that cost far more than a metadata read. */
export const MCP_IMAGE_TOOLS: ReadonlySet<string> = new Set(["read_asset"]);

/** Built-in tools that change data. Everything else built in only reads. */
export const MCP_WRITE_TOOLS: ReadonlySet<string> = new Set([
  "create_document",
  "move_document",
  "create_folder",
  "update_document",
  "delete_document",
  "restore_document",
  "restore_version",
  "embed_asset",
  "edit_document",
  "append_to_document",
  "insert_at_heading",
  "create_snippet",
  "update_snippet",
  "set_document_snippets",
]);

export const EXTENSION_ACTION_TOOL = "run_extension_action";

/** The extension action id a `run_extension_action` call names, if any. */
export function extensionActionIdOf(
  tool: string,
  args: unknown,
): string | undefined {
  if (tool !== EXTENSION_ACTION_TOOL || !isRecord(args)) {
    return undefined;
  }

  const actionId = args.actionId;
  return typeof actionId === "string" && actionId.length > 0 && actionId.length <= 200
    ? actionId
    : undefined;
}

/**
 * Whether a tool call reads or writes. `run_extension_action` follows the
 * action's own `mutates` flag; an unknown action counts as a write, the
 * conservative side (it fails anyway, but a client probing ids should not get
 * the larger budget).
 */
export function classifyMcpToolCall(tool: string, args: unknown): McpCallKind {
  if (MCP_WRITE_TOOLS.has(tool)) {
    return "write";
  }

  if (tool === EXTENSION_ACTION_TOOL) {
    const actionId = extensionActionIdOf(tool, args);
    const entry = actionId ? findAgentAction(actionId) : null;
    return entry && entry.action.mutates !== true ? "read" : "write";
  }

  return "read";
}

export type McpToolCallMessage = {
  id: string | number;
  tool: string;
  args: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The `tools/call` requests in a JSON-RPC payload (one message or a batch).
 * Anything malformed is skipped: the SDK answers it with its own error.
 */
export function extractToolCalls(payload: unknown): McpToolCallMessage[] {
  const messages = Array.isArray(payload) ? payload : [payload];
  const calls: McpToolCallMessage[] = [];

  for (const message of messages) {
    if (!isRecord(message) || message.method !== "tools/call") continue;
    const id = message.id;
    if (typeof id !== "string" && typeof id !== "number") continue;
    const params = message.params;
    if (!isRecord(params) || typeof params.name !== "string") continue;
    calls.push({ id, tool: params.name, args: params.arguments });
  }

  return calls;
}

/** Every request id in a payload, so a refused batch can answer each one. */
function requestIds(payload: unknown): Array<string | number> {
  const messages = Array.isArray(payload) ? payload : [payload];
  return messages.flatMap((message) =>
    isRecord(message) &&
    typeof message.method === "string" &&
    (typeof message.id === "string" || typeof message.id === "number")
      ? [message.id]
      : [],
  );
}

export type McpGrant = { clientId: string; userId: string };

export type McpRateLimitDecision =
  | { ok: true }
  | {
      ok: false;
      scope: keyof typeof MCP_RATE_LIMITS;
      limit: number;
      windowMs: number;
      retryAfterMs: number;
    };

/**
 * Spends one call from the grant's budgets. A write or image read is checked
 * against its own budget first, so a refused one does not also use up a call.
 */
export function checkMcpToolRateLimit(
  grant: McpGrant,
  kind: McpCallKind,
  now: number = Date.now(),
  tool?: string,
): McpRateLimitDecision {
  const base = `mcp:${grant.clientId}:${grant.userId}`;
  const scopes: Array<keyof typeof MCP_RATE_LIMITS> = [
    ...(kind === "write" ? (["write"] as const) : []),
    ...(tool && MCP_IMAGE_TOOLS.has(tool) ? (["image"] as const) : []),
    "all",
  ];

  for (const scope of scopes) {
    const { limit, windowMs } = MCP_RATE_LIMITS[scope];
    const result = checkRateLimit(`${base}:${scope}`, limit, windowMs, now);
    if (!result.ok) {
      return { ok: false, scope, limit, windowMs, retryAfterMs: result.retryAfterMs };
    }
  }

  return { ok: true };
}

/** JSON-RPC implementation-defined server error code used for rate limiting. */
export const MCP_RATE_LIMIT_ERROR_CODE = -32029;

export function rateLimitMessage(
  decision: Extract<McpRateLimitDecision, { ok: false }>,
): string {
  const seconds = Math.max(1, Math.ceil(decision.retryAfterMs / 1000));
  const what = { all: "tool calls", write: "write tool calls", image: "image reads" }[
    decision.scope
  ];
  return `Rate limit exceeded: at most ${decision.limit} ${what} per minute for this connection. Retry in ${seconds} second${seconds === 1 ? "" : "s"}.`;
}

/**
 * A JSON-RPC error answer for every request in the payload. Sent with HTTP 200
 * and `application/json` (a valid Streamable HTTP reply), so MCP clients
 * surface it as a failed call with this message instead of treating the
 * connection as broken, as they may for a 429 or 5xx.
 */
export function rateLimitedResponse(
  payload: unknown,
  decision: Extract<McpRateLimitDecision, { ok: false }>,
): Response {
  const retryAfterSeconds = Math.max(1, Math.ceil(decision.retryAfterMs / 1000));
  const error = {
    code: MCP_RATE_LIMIT_ERROR_CODE,
    message: rateLimitMessage(decision),
    data: {
      reason: "rate_limited",
      scope: decision.scope,
      limit: decision.limit,
      windowSeconds: Math.round(decision.windowMs / 1000),
      retryAfterSeconds,
    },
  };
  const answers = requestIds(payload).map((id) => ({ jsonrpc: "2.0", id, error }));
  const body = Array.isArray(payload) ? answers : answers[0];

  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Checks a POSTed MCP request's tool calls against the grant's budgets before
 * the MCP server sees it. Returns the refusal to send, or null to let the
 * request through. Never throws: an unreadable body is left for the SDK.
 */
export async function refuseOverBudgetToolCalls(
  request: Request,
  authInfo: AuthInfo | undefined,
): Promise<Response | null> {
  if (request.method !== "POST") return null;

  const userId = authInfo?.extra?.userId;
  if (!authInfo || typeof userId !== "string") return null;

  let payload: unknown;
  try {
    payload = await request.clone().json();
  } catch {
    return null;
  }

  const calls = extractToolCalls(payload);
  if (calls.length === 0) return null;

  const grant = { clientId: authInfo.clientId, userId };
  const now = Date.now();

  for (const call of calls) {
    const kind = classifyMcpToolCall(call.tool, call.args);
    const decision = checkMcpToolRateLimit(grant, kind, now, call.tool);

    if (!decision.ok) {
      const action = extensionActionIdOf(call.tool, call.args);
      recordMcpCall({
        ...grant,
        call: { tool: call.tool, action, kind, outcome: "rate_limited", at: now, durationMs: 0 },
      });
      logMcpEvent({
        event: "tool_call",
        tool: call.tool,
        action,
        kind,
        outcome: "rate_limited",
        userId: grant.userId,
        clientId: grant.clientId,
        durationMs: 0,
        limitScope: decision.scope,
        retryAfterMs: decision.retryAfterMs,
      });
      return rateLimitedResponse(payload, decision);
    }
  }

  return null;
}
