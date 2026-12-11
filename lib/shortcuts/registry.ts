// The single source of truth for user-facing keyboard shortcuts. The editor
// keymap (components/markdown/MarkdownEditor.tsx), the global shortcut matcher
// (components/shortcuts/KeybindingsProvider.tsx), and the Hotkeys settings
// section all build from this list. Completion/navigation keys (Arrow/Enter/Tab/
// Escape/"#") are editor mechanics and intentionally NOT registered here.

export type ShortcutScope = "editor" | "global";

/** Where Vault is running: a browser tab, or the Windows desktop shell. */
export type ShortcutPlatform = "web" | "desktop";

export type ShortcutDef = {
  /** Stable id, also the key under which a user override is stored. */
  id: string;
  label: string;
  /** Grouping header in settings. */
  category: string;
  scope: ShortcutScope;
  /**
   * CodeMirror-format default chord (e.g. "Mod-Shift-k"), or `null` when the
   * action has no default (a user can still assign one). The web has none for
   * tab chords because browsers reserve them.
   */
  defaultBinding: string | null;
  /**
   * The default inside the desktop app, where the browser does not own the
   * chord. Absent means "same as `defaultBinding`"; an explicit `null` means
   * no default on the desktop either.
   */
  desktopBinding?: string | null;
  /**
   * Extra chords that also fire the action in the desktop app while the
   * binding is still `desktopBinding` (not user-overridden), so the web
   * default keeps working there.
   */
  desktopAliases?: string[];
};

export const shortcuts: ShortcutDef[] = [
  // Global
  {
    id: "global.commandPalette",
    label: "Open command palette",
    category: "Global",
    scope: "global",
    defaultBinding: "Mod-k",
  },
  {
    // Only active while the Tasks extension is on.
    id: "global.quickAddTask",
    label: "Quick add task",
    category: "Global",
    scope: "global",
    defaultBinding: "Mod-Alt-t",
  },
  {
    // Not Mod-w on the web: browsers reserve Ctrl/Cmd+W and pages cannot
    // intercept it. The desktop app owns the chord.
    id: "global.closeTab",
    label: "Close tab",
    category: "Global",
    scope: "global",
    defaultBinding: "Alt-w",
    desktopBinding: "Mod-w",
    desktopAliases: ["Alt-w"],
  },
  {
    id: "global.newTab",
    label: "New tab",
    category: "Global",
    scope: "global",
    defaultBinding: null,
    desktopBinding: "Mod-t",
  },
  {
    // Most recently used order, like Alt+Tab: a quick press goes back to the
    // previous tab; holding the chord's modifier opens the tab switcher
    // (components/workspace/TabSwitcher.tsx), which releasing it commits.
    id: "global.switchRecentTab",
    label: "Switch to recent tab",
    category: "Global",
    scope: "global",
    defaultBinding: null,
    desktopBinding: "Ctrl-Tab",
  },
  {
    id: "global.switchRecentTabBack",
    label: "Switch to recent tab (from oldest)",
    category: "Global",
    scope: "global",
    defaultBinding: null,
    desktopBinding: "Ctrl-Shift-Tab",
  },
  {
    // Tab-strip order. Was Ctrl+Tab until 2026-12-08; now as in VS Code.
    id: "global.nextTab",
    label: "Next tab",
    category: "Global",
    scope: "global",
    defaultBinding: null,
    desktopBinding: "Ctrl-PageDown",
  },
  {
    id: "global.prevTab",
    label: "Previous tab",
    category: "Global",
    scope: "global",
    defaultBinding: null,
    desktopBinding: "Ctrl-PageUp",
  },
  {
    id: "global.reopenClosedTab",
    label: "Reopen closed tab",
    category: "Global",
    scope: "global",
    defaultBinding: null,
    desktopBinding: "Mod-Shift-t",
  },

  // Editor — inline formatting
  {
    id: "editor.bold",
    label: "Bold",
    category: "Formatting",
    scope: "editor",
    defaultBinding: "Mod-b",
  },
  {
    id: "editor.italic",
    label: "Italic",
    category: "Formatting",
    scope: "editor",
    defaultBinding: "Mod-i",
  },
  {
    id: "editor.inlineCode",
    label: "Inline code",
    category: "Formatting",
    scope: "editor",
    defaultBinding: "Mod-e",
  },
  {
    id: "editor.link",
    label: "Insert link",
    category: "Formatting",
    scope: "editor",
    defaultBinding: "Mod-Shift-k",
  },

  // Editor — blocks
  {
    id: "editor.heading1",
    label: "Heading 1",
    category: "Blocks",
    scope: "editor",
    defaultBinding: "Mod-Alt-1",
  },
  {
    id: "editor.heading2",
    label: "Heading 2",
    category: "Blocks",
    scope: "editor",
    defaultBinding: "Mod-Alt-2",
  },
  {
    id: "editor.heading3",
    label: "Heading 3",
    category: "Blocks",
    scope: "editor",
    defaultBinding: "Mod-Alt-3",
  },
  {
    id: "editor.bulletList",
    label: "Bullet list",
    category: "Blocks",
    scope: "editor",
    defaultBinding: "Mod-Shift-8",
  },
  {
    id: "editor.orderedList",
    label: "Numbered list",
    category: "Blocks",
    scope: "editor",
    defaultBinding: "Mod-Shift-7",
  },
  {
    // Makes the selected lines tasks, or toggles a task done/undone (the same
    // path as a click on its box). Mod-Enter as in Notion; CodeMirror's own
    // Mod-Enter (insert a blank line) still applies inside code.
    id: "editor.taskToggle",
    label: "Task: create or toggle done",
    category: "Blocks",
    scope: "editor",
    defaultBinding: "Mod-Enter",
  },
  {
    id: "editor.blockquote",
    label: "Blockquote",
    category: "Blocks",
    scope: "editor",
    defaultBinding: "Mod-Shift-9",
  },
  {
    id: "editor.codeFence",
    label: "Code block",
    category: "Blocks",
    scope: "editor",
    defaultBinding: "Mod-Alt-c",
  },
  {
    id: "editor.region",
    label: "Insert region",
    category: "Blocks",
    scope: "editor",
    defaultBinding: "Mod-Alt-r",
  },
];

const shortcutById = new Map(shortcuts.map((def) => [def.id, def]));

export function getShortcut(id: string): ShortcutDef | undefined {
  return shortcutById.get(id);
}

export function shortcutsByScope(scope: ShortcutScope): ShortcutDef[] {
  return shortcuts.filter((def) => def.scope === scope);
}

export function isShortcutId(id: string): boolean {
  return shortcutById.has(id);
}

/** The default chord for a platform, or null when there is none. */
export function defaultBindingFor(
  def: ShortcutDef,
  platform: ShortcutPlatform,
): string | null {
  if (platform === "desktop" && def.desktopBinding !== undefined) {
    return def.desktopBinding;
  }
  return def.defaultBinding;
}
