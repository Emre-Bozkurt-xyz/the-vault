/**
 * Templates for the New document dialog. Built-in ones live here; your own are
 * the documents in a folder named "Templates". Both may use macros, filled in
 * when the document is made, in the creator's local time: `{{title}}`,
 * `{{date}}`, `{{date:dddd, MMMM D}}`, `{{date+1w}}`, `{{cursor}}` and the rest
 * of `lib/template-macros.ts`.
 */
import { isFolderTemplateTitle } from "@/lib/folder-templates";
import { expandMacros, localTimestampFrom, type MacroContext } from "@/lib/template-macros";

export type BuiltInTemplate = {
  id: string;
  name: string;
  description: string;
  /** The title the dialog suggests (placeholders allowed). */
  defaultTitle: string;
  markdown: string;
  /** How the card's thumbnail is drawn. */
  preview: "blank" | "lines" | "checklist" | "columns";
};

export const BUILT_IN_TEMPLATES: readonly BuiltInTemplate[] = [
  {
    id: "blank",
    name: "Blank",
    description: "An empty page",
    defaultTitle: "Untitled document",
    markdown: "",
    preview: "blank",
  },
  {
    id: "board",
    name: "Board",
    description: "To do, Doing, Done. Opens as a board",
    defaultTitle: "Untitled board",
    markdown: ["---", "view: board", "---", "", "## To do", "", "## Doing", "", "## Done", ""].join("\n"),
    preview: "columns",
  },
  {
    id: "sprint",
    name: "Sprint board",
    description: "Ideas, Doing, Review, Done",
    defaultTitle: "Sprint {{date}}",
    markdown: [
      "---",
      "view: board",
      "tags: [sprint]",
      "---",
      "",
      "## Ideas",
      "",
      "## Doing",
      "",
      "## Review",
      "",
      "## Done",
      "",
    ].join("\n"),
    preview: "columns",
  },
  {
    id: "meeting",
    name: "Meeting notes",
    description: "Attendees, agenda, notes and action items",
    defaultTitle: "Meeting {{date}}",
    markdown: [
      "**Date:** {{weekday}} {{date}}, {{time}}",
      "**Attendees:** ",
      "",
      "## Agenda",
      "- ",
      "",
      "## Notes",
      "",
      "",
      "## Action items",
      "- [ ] ",
      "",
    ].join("\n"),
    preview: "lines",
  },
  {
    id: "journal",
    name: "Daily journal",
    description: "Today's date, how it went, what's next",
    defaultTitle: "{{weekday}} {{date}}",
    markdown: [
      "## How it's going",
      "",
      "",
      "## Today",
      "- [ ] ",
      "",
      "## Grateful for",
      "- ",
      "",
    ].join("\n"),
    preview: "lines",
  },
  {
    id: "brief",
    name: "Project brief",
    description: "Goal, scope, milestones, open questions",
    defaultTitle: "Untitled project",
    markdown: [
      "---",
      "status: draft",
      "---",
      "",
      "## Goal",
      "",
      "",
      "## Scope",
      "- **In:** ",
      "- **Out:** ",
      "",
      "## Milestones",
      "- [ ] ",
      "",
      "## Open questions",
      "- ",
      "",
    ].join("\n"),
    preview: "lines",
  },
  {
    id: "checklist",
    name: "Checklist",
    description: "A list of things to tick off",
    defaultTitle: "Checklist",
    markdown: ["- [ ] ", "- [ ] ", "- [ ] ", ""].join("\n"),
    preview: "checklist",
  },
  {
    id: "reading",
    name: "Reading notes",
    description: "Source, key ideas and quotes",
    defaultTitle: "Notes on ",
    markdown: [
      "**Source:** ",
      "",
      "## Key ideas",
      "- ",
      "",
      "## Quotes",
      "> ",
      "",
      "## My take",
      "",
    ].join("\n"),
    preview: "lines",
  },
];

export function findBuiltInTemplate(id: string): BuiltInTemplate | null {
  return BUILT_IN_TEMPLATES.find((template) => template.id === id) ?? null;
}

/**
 * Macro values for a document made now on this machine: its local clock and
 * `title`; folder and author empty. The New document dialog fills a built-in
 * template's suggested title with these.
 */
export function localTemplateContext(now: Date, title = ""): MacroContext {
  return { now: localTimestampFrom(now), title, folder: "", folderPath: "", author: "" };
}

/** Fills every macro in `text`; `{{cursor}}` is dropped. Unknown `{{…}}` stay as written. */
export function fillTemplate(text: string, context: MacroContext): string {
  return expandMacros(text, context).text;
}

/** Whether a folder holds templates: one named "Templates" (any case). */
export function isTemplatesFolderName(name: string): boolean {
  return name.trim().toLowerCase() === "templates";
}

/**
 * Whether a document is a template being written, so the editor offers macro
 * completions in it: a folder's `.template`, or a document filed directly in a
 * folder named "Templates". `folderPath` is its folder's display path
 * ("Work/Templates"), null at the root.
 */
export function isTemplateAuthoringDocument(title: string, folderPath: string | null | undefined): boolean {
  if (isFolderTemplateTitle(title)) return true;
  const folderName = folderPath?.split("/").pop();
  return folderName !== undefined && isTemplatesFolderName(folderName);
}
