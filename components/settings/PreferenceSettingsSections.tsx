"use client";

import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import {
  AlertTriangle,
  Check,
  Monitor,
  RotateCcw,
} from "lucide-react";

import { Input } from "@/components/ui/input";
import { useServerSyncedState } from "@/components/settings/use-server-synced-state";
import { useVaultTheme, type Theme } from "@/components/theme-provider";
import { useIsDesktop } from "@/components/desktop/use-desktop";
import { dispatchKeybindingsChanged } from "@/components/shortcuts/KeybindingsProvider";
import { noteConfirmMoveToBinChanged } from "@/components/workspace/move-to-bin-preference";
import { useHydrated } from "@/components/workspace/panel-visibility";
import type { Preferences } from "@/lib/settings/preferences";
import {
  bindingFromKeyboardEvent,
  formatBindingForDisplay,
  isMacPlatform,
} from "@/lib/shortcuts/binding";
import {
  defaultBindingFor,
  shortcuts,
  type ShortcutPlatform,
} from "@/lib/shortcuts/registry";
import { findConflicts, resolveKeybindings } from "@/lib/shortcuts/resolve";
import { cn } from "@/lib/utils";
import {
  saveAdvancedSettingsAction,
  saveAppearanceSettingsAction,
  saveCoreFeaturesSettingsAction,
  saveEditorSettingsAction,
  saveFilesAssetsSettingsAction,
  saveHotkeysSettingsAction,
  saveWorkspaceSettingsAction,
} from "@/server/user-settings-actions";

export type Option = [string, string];

const themes: { id: Theme; label: string }[] = [
  { id: "light", label: "Light" },
  { id: "paper", label: "Paper" },
  { id: "dark", label: "Dark" },
  { id: "graphite", label: "Graphite" },
  { id: "midnight", label: "Midnight" },
  { id: "system", label: "System" },
];

export function AppearanceSettingsSection({
  preferences,
}: {
  preferences: Preferences["appearance"];
}) {
  const { resolvedTheme, setTheme } = useVaultTheme();
  const [state, setState] = useServerSyncedState(preferences);
  const [isPending, startTransition] = useTransition();

  function update(next: Preferences["appearance"]) {
    setState(next);
    if (next.themeId !== resolvedTheme) setTheme(next.themeId);
    startTransition(() => saveAppearanceSettingsAction(next));
  }

  return (
    <SettingsGroup saving={isPending}>
      <fieldset className="pb-5">
        <legend className="mb-3 text-sm font-medium">Theme</legend>
        <div className="grid grid-cols-3 gap-3 @xl:grid-cols-6">
          {themes.map(({ id, label }) => (
            <label key={id} className="group grid min-w-0 cursor-pointer gap-2 text-center">
              <input
                type="radio"
                name="appearance-theme"
                className="peer sr-only"
                checked={resolvedTheme === id}
                onChange={() => update({ ...state, themeId: id })}
              />
              <span
                aria-hidden
                className="rounded-md border border-foreground/15 p-0.5 transition-colors group-hover:border-foreground/50 peer-checked:border-vault-caret peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2"
              >
                <span
                  data-theme={id}
                  className={cn(
                    "vault-display grid h-12 place-items-center rounded-[4px] bg-background text-2xl text-foreground",
                    id === "dark" && "dark",
                    id === "light" && "bg-neutral-50 text-neutral-900",
                    id === "system" && "bg-muted text-muted-foreground",
                  )}
                >
                  {id === "system" ? <Monitor className="size-5" /> : "Aa"}
                </span>
              </span>
              <span className="text-xs text-muted-foreground peer-checked:font-medium peer-checked:text-foreground">{label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <SettingRow title="Accent color" description="Reserved for buttons, focus rings, and selected states.">
        <SelectControl
          value={state.accentColor}
          onChange={(accentColor) =>
            update({
              ...state,
              accentColor: accentColor as Preferences["appearance"]["accentColor"],
            })
          }
          options={[
            ["neutral", "Neutral"],
            ["blue", "Blue"],
            ["green", "Green"],
            ["rose", "Rose"],
          ]}
        />
      </SettingRow>
      <SettingRow title="Editor font size" description="Default text size for editable Markdown.">
        <NumberControl
          value={state.editorFontSize}
          min={13}
          max={22}
          onChange={(editorFontSize) => update({ ...state, editorFontSize })}
        />
      </SettingRow>
      <SettingRow title="Reading font size" description="Default text size for rendered documents.">
        <NumberControl
          value={state.readingFontSize}
          min={14}
          max={24}
          onChange={(readingFontSize) => update({ ...state, readingFontSize })}
        />
      </SettingRow>
      <SettingRow title="Monospace font" description="Source editor and code font preference.">
        <SelectControl
          value={state.monospaceFont}
          onChange={(monospaceFont) =>
            update({
              ...state,
              monospaceFont:
                monospaceFont as Preferences["appearance"]["monospaceFont"],
            })
          }
          options={[
            ["geist", "Geist Mono"],
            ["system", "System mono"],
            ["serif", "Serif source"],
          ]}
        />
      </SettingRow>
      <SettingRow title="Readable line length" description="Limit document width for longer reading sessions.">
        <ToggleControl
          checked={state.readableLineLength}
          onChange={(readableLineLength) =>
            update({ ...state, readableLineLength })
          }
        />
      </SettingRow>
    </SettingsGroup>
  );
}

export function WorkspaceSettingsSection({
  preferences,
}: {
  preferences: Preferences["workspace"];
}) {
  const [state, setState] = useServerSyncedState(preferences);
  const [isPending, startTransition] = useTransition();

  function update(next: Preferences["workspace"]) {
    setState(next);
    startTransition(() => saveWorkspaceSettingsAction(next));
  }

  return (
    <SettingsGroup saving={isPending}>
      <SettingRow title="Restore open tabs" description="Bring back workspace tabs after reload.">
        <ToggleControl
          checked={state.restoreTabs}
          onChange={(restoreTabs) => update({ ...state, restoreTabs })}
        />
      </SettingRow>
      <SettingRow title="Remember panels" description="Restore panel widths and collapsed state.">
        <ToggleControl
          checked={state.rememberPanels}
          onChange={(rememberPanels) => update({ ...state, rememberPanels })}
        />
      </SettingRow>
      <SettingRow title="Open links in new tab" description="Prefer new workspace tabs for internal links.">
        <ToggleControl
          checked={state.openLinksInNewTab}
          onChange={(openLinksInNewTab) =>
            update({ ...state, openLinksInNewTab })
          }
        />
      </SettingRow>
      <SettingRow title="Default left panel" description="Panel selected when no route implies one.">
        <SelectControl
          value={state.defaultPanel}
          onChange={(defaultPanel) =>
            update({
              ...state,
              defaultPanel:
                defaultPanel as Preferences["workspace"]["defaultPanel"],
            })
          }
          options={[
            ["files", "Files"],
            ["search", "Search"],
            ["gallery", "Gallery"],
            ["assets", "Assets"],
            ["docs", "Docs"],
          ]}
        />
      </SettingRow>
    </SettingsGroup>
  );
}

export function EditorSettingsSection({
  preferences,
}: {
  preferences: Preferences["editor"];
}) {
  const [state, setState] = useServerSyncedState(preferences);
  const [isPending, startTransition] = useTransition();

  function update(next: Preferences["editor"]) {
    setState(next);
    startTransition(() => saveEditorSettingsAction(next));
  }

  return (
    <SettingsGroup saving={isPending}>
      <SettingRow title="Default editor mode" description="The initial view for newly opened Markdown tabs.">
        <SelectControl
          value={state.defaultMode}
          onChange={(defaultMode) =>
            update({
              ...state,
              defaultMode: defaultMode as Preferences["editor"]["defaultMode"],
            })
          }
          options={[
            ["live", "Live"],
            ["read", "Read"],
            ["source", "Source"],
          ]}
        />
      </SettingRow>
      <SettingRow title="Line numbers" description="Show line numbers in source-style editing modes.">
        <ToggleControl
          checked={state.lineNumbers}
          onChange={(lineNumbers) => update({ ...state, lineNumbers })}
        />
      </SettingRow>
      <SettingRow title="Readable line length" description="Constrain the editor column width.">
        <ToggleControl
          checked={state.readableLineLength}
          onChange={(readableLineLength) =>
            update({ ...state, readableLineLength })
          }
        />
      </SettingRow>
      <SettingRow title="Browser spellcheck" description="Allow the browser to underline spelling issues.">
        <ToggleControl
          checked={state.spellcheck}
          onChange={(spellcheck) => update({ ...state, spellcheck })}
        />
      </SettingRow>
      <SettingRow title="Slash command menu" description="Type / in the editor to insert blocks (headings, tables, callouts, and more).">
        <ToggleControl
          checked={state.slashMenu}
          onChange={(slashMenu) => update({ ...state, slashMenu })}
        />
      </SettingRow>
      <SettingRow title="Suggest while typing in code" description="Open completions by themselves in code blocks. Ctrl+Space always opens them.">
        <ToggleControl
          checked={state.codeSuggestions}
          onChange={(codeSuggestions) => update({ ...state, codeSuggestions })}
        />
      </SettingRow>
      <SettingRow title="Autosave delay" description="Delay in milliseconds before a quiet editor saves.">
        <NumberControl
          value={state.autoSaveDelayMs}
          min={300}
          max={5000}
          step={100}
          onChange={(autoSaveDelayMs) =>
            update({ ...state, autoSaveDelayMs })
          }
        />
      </SettingRow>
    </SettingsGroup>
  );
}

export function FilesAssetsSettingsSection({
  preferences,
}: {
  preferences: Preferences["filesAssets"];
}) {
  const [state, setState] = useServerSyncedState(preferences);
  const [isPending, startTransition] = useTransition();

  function update(next: Preferences["filesAssets"]) {
    setState(next);
    if (next.confirmMoveToBin !== state.confirmMoveToBin) {
      noteConfirmMoveToBinChanged(next.confirmMoveToBin);
    }
    startTransition(() => saveFilesAssetsSettingsAction(next));
  }

  return (
    <SettingsGroup saving={isPending}>
      <SettingRow title="Default image layout" description="Layout applied when inserting uploaded images.">
        <SelectControl
          value={state.defaultImageLayout}
          onChange={(defaultImageLayout) =>
            update({
              ...state,
              defaultImageLayout:
                defaultImageLayout as Preferences["filesAssets"]["defaultImageLayout"],
            })
          }
          options={[
            ["block", "Block"],
            ["wrap", "Text wrap"],
            ["inline", "Inline"],
          ]}
        />
      </SettingRow>
      <SettingRow title="Default image width" description="Initial size for newly inserted image embeds.">
        <SelectControl
          value={state.defaultImageWidth}
          onChange={(defaultImageWidth) =>
            update({
              ...state,
              defaultImageWidth:
                defaultImageWidth as Preferences["filesAssets"]["defaultImageWidth"],
            })
          }
          options={[
            ["small", "Small"],
            ["medium", "Medium"],
            ["large", "Large"],
            ["full", "Full"],
          ]}
        />
      </SettingRow>
      <SettingRow title="Copy embeds with title" description="Use display names in copied asset embeds.">
        <ToggleControl
          checked={state.copyEmbedsWithTitle}
          onChange={(copyEmbedsWithTitle) =>
            update({ ...state, copyEmbedsWithTitle })
          }
        />
      </SettingRow>
      <SettingRow title="Open PDFs in new tab" description="Avoid replacing the workspace tab when opening PDFs.">
        <ToggleControl
          checked={state.openPdfsInNewTab}
          onChange={(openPdfsInNewTab) =>
            update({ ...state, openPdfsInNewTab })
          }
        />
      </SettingRow>
      <SettingRow title="Private embed warning" description="Warn before publishing docs that reference private assets.">
        <ToggleControl
          checked={state.showPrivatePublishWarning}
          onChange={(showPrivatePublishWarning) =>
            update({ ...state, showPrivatePublishWarning })
          }
        />
      </SettingRow>
      <SettingRow
        title="Confirm before moving to Bin"
        description="Ask before a document goes to the Bin. Binned documents can always be restored."
      >
        <ToggleControl
          checked={state.confirmMoveToBin}
          onChange={(confirmMoveToBin) => update({ ...state, confirmMoveToBin })}
        />
      </SettingRow>
      <SettingRow
        title="Auto-delete binned documents"
        description="How long archived documents stay in the Bin before they are permanently deleted."
      >
        <SelectControl
          value={
            state.binRetentionDays === null
              ? "never"
              : String(state.binRetentionDays)
          }
          onChange={(value) =>
            update({
              ...state,
              binRetentionDays: value === "never" ? null : Number(value),
            })
          }
          options={[
            ["7", "After 7 days"],
            ["14", "After 14 days"],
            ["30", "After 30 days"],
            ["60", "After 60 days"],
            ["90", "After 90 days"],
            ["never", "Never"],
          ]}
        />
      </SettingRow>
    </SettingsGroup>
  );
}

export function HotkeysSettingsSection({
  preferences,
}: {
  preferences: Preferences["hotkeys"];
}) {
  const [state, setState] = useServerSyncedState(preferences);
  const [isPending, startTransition] = useTransition();
  const isMac = useHydrated() && isMacPlatform();
  const platform: ShortcutPlatform = useIsDesktop() ? "desktop" : "web";

  function update(next: Preferences["hotkeys"]) {
    setState(next);
    // Apply live to the editor/palette, then persist.
    dispatchKeybindingsChanged({
      overrides: next.keybindings,
      editorShortcutsEnabled: next.editorShortcutsEnabled,
    });
    startTransition(() => saveHotkeysSettingsAction(next));
  }

  function setBinding(id: string, binding: string | null) {
    update({ ...state, keybindings: { ...state.keybindings, [id]: binding } });
  }

  function resetBinding(id: string) {
    const keybindings = { ...state.keybindings };
    delete keybindings[id];
    update({ ...state, keybindings });
  }

  // The binding actually in effect: desktop defaults apply inside the app.
  const resolved = resolveKeybindings(state.keybindings, platform);
  const conflicts = findConflicts(resolved);
  const categories = [...new Set(shortcuts.map((shortcut) => shortcut.category))];

  return (
    <SettingsGroup saving={isPending}>
      <SettingRow title="Editor shortcuts" description="Enable Markdown editing shortcuts.">
        <ToggleControl
          checked={state.editorShortcutsEnabled}
          onChange={(editorShortcutsEnabled) =>
            update({ ...state, editorShortcutsEnabled })
          }
        />
      </SettingRow>

      {categories.map((category) => (
        <Fragment key={category}>
          {shortcuts
            .filter((shortcut) => shortcut.category === category)
            .map((shortcut) => (
              <SettingRow
                key={shortcut.id}
                title={shortcut.label}
                description={
                  conflicts.has(shortcut.id)
                    ? `${category} · conflicts with another shortcut`
                    : category
                }
              >
                <KeyCaptureControl
                  binding={resolved[shortcut.id]}
                  isMac={isMac}
                  conflict={conflicts.has(shortcut.id)}
                  dimmed={
                    shortcut.scope === "editor" && !state.editorShortcutsEnabled
                  }
                  isDefault={!(shortcut.id in state.keybindings)}
                  noDefault={defaultBindingFor(shortcut, platform) === null}
                  onCapture={(binding) => setBinding(shortcut.id, binding)}
                  onDisable={() => setBinding(shortcut.id, null)}
                  onReset={() => resetBinding(shortcut.id)}
                />
              </SettingRow>
            ))}
        </Fragment>
      ))}

      <SettingRow title="Vim mode" description="Reserved for a future editor keymap.">
        <ToggleControl
          checked={state.vimMode}
          onChange={(vimMode) => update({ ...state, vimMode })}
        />
      </SettingRow>
    </SettingsGroup>
  );
}

function KeyCaptureControl({
  binding,
  isMac,
  conflict,
  dimmed,
  isDefault,
  noDefault,
  onCapture,
  onDisable,
  onReset,
}: {
  binding: string | null;
  isMac: boolean;
  conflict: boolean;
  dimmed: boolean;
  isDefault: boolean;
  /** The action ships without a default chord here: show "None", not "Disabled". */
  noDefault: boolean;
  onCapture: (binding: string) => void;
  onDisable: () => void;
  onReset: () => void;
}) {
  const [capturing, setCapturing] = useState(false);

  // While capturing, swallow every keystroke at the window's capture phase so it
  // can't trigger app shortcuts or (where the browser allows) native ones. Note:
  // a few chords are browser-reserved (e.g. Firefox Ctrl+Shift+P / Ctrl+T) and
  // cannot be intercepted by any web page.
  useEffect(() => {
    if (!capturing) {
      return;
    }

    function onKeyDown(event: KeyboardEvent) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();

      if (event.key === "Escape") {
        setCapturing(false);
        return;
      }

      if (event.key === "Backspace" || event.key === "Delete") {
        setCapturing(false);
        onDisable();
        return;
      }

      const next = bindingFromKeyboardEvent(event);
      if (next) {
        setCapturing(false);
        onCapture(next);
      }
    }

    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [capturing, onCapture, onDisable]);

  const command = useContext(ControlLabel);
  const label = capturing
    ? "Press keys…"
    : binding
      ? formatBindingForDisplay(binding, isMac)
      : isDefault && noDefault
        ? "None"
        : "Disabled";

  return (
    <div className="flex items-center gap-1.5">
      {conflict && !capturing ? (
        <AlertTriangle className="size-3.5 text-destructive" />
      ) : null}
      <button
        type="button"
        aria-label={command ? `${command}: ${label}` : label}
        onClick={() => setCapturing(true)}
        onBlur={() => setCapturing(false)}
        className={cn(
          "h-8 min-w-24 rounded-md border px-2 text-[0.8125rem] transition-colors",
          capturing
            ? "border-ring ring-1 ring-ring"
            : "border-input bg-background hover:border-ring",
          conflict && !capturing && "border-destructive text-destructive",
          dimmed && "opacity-50",
        )}
      >
        {label}
      </button>
      {!isDefault ? (
        <button
          type="button"
          onClick={onReset}
          aria-label="Reset to default"
          title="Reset to default"
          className="grid size-7 place-items-center rounded text-muted-foreground transition hover:bg-muted hover:text-foreground"
        >
          <RotateCcw className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}

export function CoreFeaturesSettingsSection({
  preferences,
}: {
  preferences: Preferences["coreFeatures"];
}) {
  const [state, setState] = useServerSyncedState(preferences);
  const [isPending, startTransition] = useTransition();

  function update(next: Preferences["coreFeatures"]) {
    setState(next);
    startTransition(() => saveCoreFeaturesSettingsAction(next));
  }

  return (
    <SettingsGroup saving={isPending}>
      {[
        ["livePreview", "Live preview blocks", "Show formatted blocks while editing in Live mode."],
        ["wikiLinks", "Wiki links", "Internal links and document embeds."],
        ["assetEmbeds", "Asset embeds", "Uploaded asset embeds and groups."],
        ["callouts", "Callouts", "Obsidian-style callout blocks."],
        ["math", "Math", "LaTeX math rendering and previews."],
        ["documentEmbeds", "Document transclusions", "Embedded document cards."],
      ].map(([key, title, description]) => (
        <SettingRow key={key} title={title} description={description}>
          <ToggleControl
            checked={state[key as keyof Preferences["coreFeatures"]]}
            onChange={(value) =>
              update({ ...state, [key]: value })
            }
          />
        </SettingRow>
      ))}
    </SettingsGroup>
  );
}

export function AdvancedSettingsSection({
  preferences,
}: {
  preferences: Preferences["advanced"];
}) {
  const [state, setState] = useServerSyncedState(preferences);
  const [isPending, startTransition] = useTransition();

  function update(next: Preferences["advanced"]) {
    setState(next);
    startTransition(() => saveAdvancedSettingsAction(next));
  }

  return (
    <SettingsGroup saving={isPending}>
      <SettingRow title="History restore debug logs" description="Write workspace history restore diagnostics to the browser console.">
        <ToggleControl
          checked={state.debugHistoryRestore}
          onChange={(debugHistoryRestore) =>
            update({ ...state, debugHistoryRestore })
          }
        />
      </SettingRow>
      <SettingRow title="Confirm destructive actions" description="Prefer confirmation flows for delete, archive, and reset operations.">
        <ToggleControl
          checked={state.confirmDestructiveActions}
          onChange={(confirmDestructiveActions) =>
            update({ ...state, confirmDestructiveActions })
          }
        />
      </SettingRow>
      <SettingRow title="Reduce motion" description="Reduce optional transitions where supported.">
        <ToggleControl
          checked={state.reduceMotion}
          onChange={(reduceMotion) => update({ ...state, reduceMotion })}
        />
      </SettingRow>
    </SettingsGroup>
  );
}

export function CoreCommandsSettingsSection() {
  return (
    <section>
      <h3 className="mb-2 text-sm font-medium">Commands</h3>
      {[
        ["Create document", "Available from the file panel and new tab.", "Default"],
        ["Insert asset group", "Available from the Markdown toolbar.", "Default"],
        ["Create restore point", "Available from the document context panel.", "Default"],
      ].map(([title, description, value]) => (
        <SettingRow key={title} title={title} description={description}>
          <span className="text-sm text-muted-foreground">{value}</span>
        </SettingRow>
      ))}
    </section>
  );
}

export function SaveStatus({ saving }: { saving: boolean }) {
  return (
    <span role="status" data-settings-status="" className="absolute top-8 right-5 flex items-center gap-1.5 text-xs text-muted-foreground md:top-12 md:right-16">
      {!saving && <Check className="size-3.5" />}
      {saving ? "Saving…" : "Saved"}
    </span>
  );
}

function SettingsGroup({ saving, children }: { saving: boolean; children: ReactNode }) {
  return (
    <section>
      <SaveStatus saving={saving} />
      {children}
    </section>
  );
}

const ControlLabel = createContext<string | undefined>(undefined);

export function SettingRow({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid grid-cols-1 items-center gap-x-5 gap-y-2 border-t border-border/60 py-3.5 has-[[role=switch]]:grid-cols-[minmax(0,1fr)_auto] @md:grid-cols-[minmax(0,1fr)_auto]">
      <div className="min-w-0">
        <p className="text-sm font-medium">{title}</p>
        {description && <p className="mt-0.5 text-[0.8125rem] leading-5 text-muted-foreground">{description}</p>}
      </div>
      <div className="flex min-w-0 items-center @md:max-w-56 @md:justify-end">
        <ControlLabel.Provider value={title}>{children}</ControlLabel.Provider>
      </div>
    </div>
  );
}

export function ToggleControl({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Explicit name for switches outside a SettingRow. */
  label?: string;
  disabled?: boolean;
}) {
  const rowLabel = useContext(ControlLabel);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label ?? rowLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-[1.375rem] w-[2.375rem] shrink-0 rounded-full transition-colors outline-offset-4 before:absolute before:-inset-y-2 before:inset-x-0 disabled:opacity-60",
        checked ? "bg-primary" : "bg-foreground/20",
      )}
    >
      <span className={cn(
        "absolute top-[3px] left-[3px] size-4 rounded-full shadow-sm motion-safe:transition-transform",
        checked ? "translate-x-4 bg-primary-foreground" : "bg-background",
      )} />
    </button>
  );
}

export function SelectControl({
  value,
  options,
  wide = false,
  onChange,
}: {
  value: string;
  options: Option[];
  wide?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <select
      aria-label={useContext(ControlLabel)}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={cn(
        "h-9 w-full min-w-0 truncate rounded-md border border-input bg-muted/35 px-2 text-sm outline-none transition-colors focus:border-ring [&>option]:bg-background",
        wide ? "@md:w-56" : "@md:w-40",
      )}
    >
      {options.map(([optionValue, label]) => (
        <option key={optionValue} value={optionValue}>
          {label}
        </option>
      ))}
    </select>
  );
}

export function NumberControl({
  value,
  min,
  max,
  step = 1,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
}) {
  return (
    <Input
      type="number"
      aria-label={useContext(ControlLabel)}
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(event) => onChange(Number(event.target.value))}
      className="w-24 tabular-nums"
    />
  );
}
