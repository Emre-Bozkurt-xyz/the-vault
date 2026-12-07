/**
 * The folder-template part of MCP `create_document`'s result
 * (docs/31_FOLDER_TEMPLATES_PLAN.md). Pure, so the wording is unit-tested. No
 * document text goes in: only the template's id and path.
 */

type TemplateOutcome = {
  template: { id: string; path: string } | null;
  applied: boolean;
};

/** Extra result fields: none when the folder has no readable template. */
export function templateResultFields(plan: TemplateOutcome):
  | Record<string, never>
  | {
      template: { id: string; path: string };
      note: string;
    } {
  if (!plan.template) return {};

  return {
    template: plan.template,
    note: plan.applied
      ? "The document was started from this folder's template, with its placeholders filled."
      : "Documents in this folder normally start from this template. Read it to follow its structure.",
  };
}
