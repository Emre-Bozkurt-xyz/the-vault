import { schemaSignature } from "@/lib/mcp/schema-signature";

/**
 * The text behind `list_extension_actions`. Sending every action's full schema
 * cost some 15,000 tokens with a few extensions on, mostly for actions the
 * request had nothing to do with. So: an overview of what there is, then one
 * extension's actions with inputs an agent can write a call from.
 *
 * Pure: plain data in, text out.
 */

export type ListedAction = {
  id: string;
  title: string;
  description: string;
  scope: "document" | "workspace";
  mutates: boolean;
  extensionId: string;
  inputSchema: unknown;
  documentInstanceCount?: number;
  runnableInDocument?: boolean;
};

export type ActionListing = {
  actions: readonly ListedAction[];
  extensions: ReadonlyArray<{
    id: string;
    name: string;
    description: string;
    agentGuide: string | null;
  }>;
  disabledExtensions: ReadonlyArray<{
    id: string;
    name: string;
    description: string;
    actions: ReadonlyArray<{ id: string; title: string }>;
  }>;
};

/** `vault.tasks` as an agent would name it: `tasks`. */
function shortId(extensionId: string): string {
  return extensionId.split(".").at(-1) ?? extensionId;
}

const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();

function disabledLines(listing: ActionListing): string[] {
  if (listing.disabledExtensions.length === 0) return [];
  return [
    "",
    "Turned off. If one fits the request, ask the user to turn it on in Settings → Extensions:",
    ...listing.disabledExtensions.map(
      (extension) => `- ${extension.name}: ${oneLine(extension.description)}`,
    ),
  ];
}

export function actionOverview(listing: ActionListing): string {
  const lines = listing.extensions.flatMap((extension) => {
    const prefix = `${extension.id}.`;
    return [
      "",
      `${shortId(extension.id)}: ${oneLine(extension.description)}`,
      ...listing.actions
        .filter((action) => action.extensionId === extension.id)
        .map((action) => `- ${action.id.startsWith(prefix) ? action.id.slice(prefix.length) : action.id}: ${action.title}`),
    ];
  });

  return [
    listing.extensions.length > 0
      ? "Pass `extension` (e.g. \"" + shortId(listing.extensions[0]!.id) + "\") to get its actions' inputs before running one."
      : "No extension with actions is turned on.",
    ...lines,
    ...disabledLines(listing),
  ].join("\n");
}

/** One extension's actions in full, or an error naming the ones there are. */
export function extensionDetail(
  listing: ActionListing,
  wanted: string,
): { ok: true; text: string } | { ok: false; error: string } {
  const key = wanted.trim().toLowerCase();
  const matches = (extension: { id: string; name: string }) =>
    [extension.id, shortId(extension.id), extension.name].some((name) => name.toLowerCase() === key);

  const extension = listing.extensions.find(matches);

  if (!extension) {
    const off = listing.disabledExtensions.find(matches);
    return {
      ok: false,
      error: off
        ? `${off.name} is turned off. Ask the user to turn it on in Settings → Extensions.`
        : `No extension "${wanted}". There are: ${listing.extensions.map((entry) => shortId(entry.id)).join(", ") || "none turned on"}.`,
    };
  }

  const actions = listing.actions.filter((action) => action.extensionId === extension.id);

  return {
    ok: true,
    text: [
      `${extension.name}. Run these with run_extension_action.`,
      ...(extension.agentGuide ? ["", extension.agentGuide] : []),
      ...actions.flatMap((action) => {
        const facts = [
          action.mutates ? "changes data" : "reads",
          ...(action.scope === "document" ? ["needs documentId"] : []),
          ...(action.documentInstanceCount !== undefined
            ? [`${action.documentInstanceCount} in this document`]
            : []),
          ...(action.runnableInDocument === false ? ["you cannot run it on this document"] : []),
        ];
        return [
          "",
          `${action.id} (${facts.join(", ")})`,
          oneLine(action.description),
          `input: ${schemaSignature(action.inputSchema)}`,
        ];
      }),
    ].join("\n"),
  };
}
