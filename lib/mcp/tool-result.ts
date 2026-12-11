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

export function json(value: unknown): ToolResult {
  return text(JSON.stringify(value, null, 2));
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
