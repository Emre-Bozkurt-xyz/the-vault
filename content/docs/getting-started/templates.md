---
title: Templates
slug: templates
category: Getting started
order: 45
public: true
---

# Templates

A template is a document that new documents start from. Vault has a few
built in, you can keep your own, and a folder can have one that every new
document made inside it starts from.

## The New document dialog

**New document** (in the sidebar, on the new tab page, or in a folder's menu)
opens a dialog with a title, a folder and a set of templates:

- **From this folder**: the folder's own template, when the chosen folder (or
  a folder above it) has one. See [Folder templates](#folder-templates).
- **Templates**: the built-in ones: Blank, Board, Sprint board, Meeting notes,
  Daily journal, Project brief, Checklist and Reading notes.
- **Your templates**: your own (below).

Pick one, adjust the title and press **Create**. A template is copied once,
when the document is made: changing the template later never touches the
documents made from it.

## Your own templates

Any document in a folder named **Templates** is one of your templates and
shows under **Your templates** in the dialog. Write it as you would any
document: headings, checklists, properties, embeds. The new document gets the
template's text, with its [macros](#macros) filled in.

## Folder templates

A document named `.template` (with the leading dot) is that folder's template.
New documents made in the folder start from it, and so do new documents in the
folders beneath it, unless one of those has a `.template` of its own: the
nearest one wins.

To make or edit one, open the folder's menu in the file browser and choose
**Edit folder template**. It opens the folder's `.template`, creating an empty
one first if there is none.

Folders shared with you work the same way. If you can edit a shared folder,
its template applies to the documents you make there, and its menu has
**Edit folder template** too. A template only reaches you through folders you
can see: one that sits above a folder that is not shared with you is not used.

A folder template is used:

- in the New document dialog, where it is picked for you under **From this
  folder** whenever the chosen folder has one. Choosing another template
  instead replaces it; the two are never merged.
- when you create a note from a `[[link]]`: typing `[[New idea]]` and choosing
  **Create “New idea”** files the new document beside the one you are writing
  in, starting from that folder's template.
- when a connected AI agent creates a document in the folder and gives no text
  of its own. If the agent does supply text it is kept as written, and the
  agent is told the folder has a template so it can read it and follow it.

It is not applied when you move or duplicate a document, or to documents that
extensions create.

Documents whose names start with a dot, such as `.template`, stay out of the
way: they are left out of **Recent**, the new tab search and the
**Ctrl/Cmd+K** search, and a checklist in one is not a task, so it never shows in your
agenda or task lists. They still appear in the file browser and the Search
panel.

## Macros

A template can hold placeholders in double braces, filled in when the
document is made, in your local time.

You do not have to remember them. In a template (a `.template`, or a document
in a folder named **Templates**), typing `{{` opens a menu of every macro, each
shown with what it would give right now. After `{{date+` or `{{date-` it offers
the units for the number you type, and after `{{date:` or `{{time:` it offers
ready formats and the tokens that fit as you type, with a live preview.

The macros:

| Macro | Becomes |
|---|---|
| `{{title}}` | The new document's title |
| `{{date}}` | Today, as `2026-12-06` |
| `{{time}}` | The time, as `14:07` |
| `{{weekday}}` | Today's weekday, as `Sunday` |
| `{{date:FORMAT}}`, `{{time:FORMAT}}` | The date or time in a format of your own (below) |
| `{{date+3d}}`, `{{date-1w}}` | A date before or after today: `d` days, `w` weeks, `M` months, `y` years |
| `{{folder}}` | The name of the folder the document is made in (empty outside a folder) |
| `{{folderPath}}` | That folder's path, as `Food/Marinades` |
| `{{author}}` | Your name |
| `{{cursor}}` | Where the caret is placed when the new document opens |

Macro names can be written in any case (`{{Title}}`), and spaces inside the
braces are fine. Anything Vault does not recognise, such as `{{name}}`, is left
exactly as written.

### Date formats

A format is built from these pieces; any other character is kept as it is.

| Piece | Example |
|---|---|
| `YYYY`, `YY` | `2026`, `26` |
| `MMMM`, `MMM`, `MM`, `M` | `December`, `Dec`, `12`, `12` |
| `DD`, `D` | `06`, `6` |
| `dddd`, `ddd` | `Sunday`, `Sun` |
| `HH`, `H` | `14`, `14` (24-hour clock) |
| `hh`, `h` | `02`, `2` (12-hour clock) |
| `mm`, `ss` | minutes, seconds |
| `A`, `a` | `PM`, `pm` |
| `[text]` | `text`, kept as written |

Format pieces are case-sensitive: `MM` is the month, `mm` the minutes. Wrap
words in square brackets so their letters are not read as pieces:
`{{date:[Week of] MMM D}}` gives `Week of Dec 6`.

An offset and a format go together, offset first: `{{date+1w:dddd, MMM D}}`.
Moving by months or years keeps the day of the month where it can, or uses the
month's last day: a month after January 31 is the last day of February.

### Examples

A recipe template in a `Food` folder, linking every recipe back to the hub
page and putting the caret on the first ingredient:

```md
Back to [[Food]] · {{folderPath}}

## Ingredients

- {{cursor}}

## Method

1. 
```

A daily journal, titled however you like, that opens with the full date:

```md
# {{date:dddd, MMMM D}}

## Today

- [ ] 
```

A follow-up task due three days after the document is made:

```md
- [ ] Follow up with {{author}}'s notes :due[{{date+3d}}]
```

## Related

- [[guide:folders-and-default-tags]]
- [[guide:wiki-links-and-embeds]]
- [[guide:tasks]]
- [[guide:boards]]
