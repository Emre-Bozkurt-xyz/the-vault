---
title: Boards
slug: boards
category: Getting started
order: 50
public: true
---

# Boards

A board is an ordinary document drawn as columns of cards. Add `view: board`
to its properties (or pick **Board** or **Sprint board** when you create a
document) and each `## heading` becomes a column, each task line under it a
card. It stays plain Markdown underneath, so history, search, sharing and live
collaboration all work as they do for any document. **Markdown** in the header
shows the text beside the board.

```md
---
view: board
---

## Doing

- [/] Lantern shader #art :priority[high] :due[2026-12-02]
  A note under the card.
  - [ ] A subtask
```

## Adding cards

Click **Add card** under a column (or press `N`) and type. A few words become
the card's details as you type, shown under the field before you press Enter:

| Type | Becomes |
|---|---|
| `#tag` | A tag chip |
| `!high`, `!medium`, `!low` | Priority |
| `@today`, `@tomorrow`, `@fri`, `@dec 3` | Due date |
| `every week` | A repeat |

The field stays open for the next card; Esc closes it.

## Finding cards

Type in **Filter cards** in the header (or press `/`). Cards that don't match
fade, and each column shows how many match. You can combine words, `#tag`,
`!high`, `@overdue`, `@today`, `@week` and `is:done`. Click a tag chip on a card
to filter by it, and again to stop.

## Keys

Hover a card, or focus it with Tab, then:

| Key | Does |
|---|---|
| `Space` | Start or pause |
| `W` | Done (or reopen) |
| `P` / `D` | Cycle priority / due date |
| `R` | Rename in place |
| `Enter` | Open the card |
| Arrow keys (or `H` `J` `K` `L`) | Next card |
| `Shift` + arrow keys | Move the card |

Drag cards between columns, or right-click a card, column or the empty canvas
for everything else. On a phone, tap a card to open it and press and hold for
its menu.

## Columns and subtasks

The arrows beside a column's count collapse it to a slim strip, handy for a
long Done column. That is your view only: other people see the board as they
left it. Click a card's subtask count to tick subtasks right on the card.
