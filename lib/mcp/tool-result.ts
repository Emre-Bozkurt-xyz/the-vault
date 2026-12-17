/** Shared result shaping for the Vault MCP tools. */

export type ToolContent =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };

export type ToolResult = {
  content: ToolContent[];
  isError?: boolean;
};

export function text(value: string): ToolResult {
  return { content: [{ type: "text", text: value }] };
}

/** Compact on purpose: indentation was a quarter of a typical answer. */
export function json(value: unknown): ToolResult {
  return text(JSON.stringify(value));
}

/**
 * Facts about a text, then the text itself in its own block. Not a JSON field:
 * escaping costs tokens, and an agent copies edit anchors straight from it.
 */
export function withBody(details: unknown, body: string): ToolResult {
  return { content: [...json(details).content, { type: "text", text: body }] };
}

/** An MCP image content block (`data` is base64) followed by what it is. */
export function image(data: string, mimeType: string, details: unknown): ToolResult {
  return { content: [{ type: "image", data, mimeType }, ...json(details).content] };
}

export function failure(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

/**
 * Wraps a tool body so unauthenticated/expected errors surface as MCP tool
 * errors (`isError`) rather than crashing the transport.
 */
export async function runTool(
  body: () => Promise<ToolResult>,
): Promise<ToolResult> {
  try {
    return await body();
  } catch (error) {
    return failure(error instanceof Error ? error.message : "Unexpected error.");
  }
}

/** A timestamp to the minute: enough to compare and sort by, and half the length. */
export function minute(date: Date): string {
  return `${date.toISOString().slice(0, 16)}Z`;
}

/** The value without its null and undefined fields, at any depth. */
export function withoutNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutNulls);
  if (typeof value !== "object" || value === null || value instanceof Date) return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, entry]) =>
      entry === null || entry === undefined ? [] : [[key, withoutNulls(entry)]],
    ),
  );
}
