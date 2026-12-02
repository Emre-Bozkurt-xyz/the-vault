"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";

import { ToggleControl } from "@/components/settings/PreferenceSettingsSections";
import { getDesktopAppInfo } from "@/lib/desktop/bridge";
import {
  acceleratorFromKeyEvent,
  acceleratorParts,
  getDesktopSettingsState,
  getServerDesktopSettingsState,
  saveDesktopSettings,
  subscribeDesktopSettings,
  type DesktopSettings,
  type DesktopSettingsPatch,
} from "@/lib/desktop/settings";
import { checkForUpdate, installUpdate, type UpdateCheckResult } from "@/lib/desktop/updates";
import {
  getServerSnapLayoutsOnHover,
  setSnapLayoutsOnHover,
  snapLayoutsOnHoverEnabled,
  subscribeSnapLayoutsOnHover,
} from "@/lib/desktop/window";
import { cn } from "@/lib/utils";

/**
 * Settings → Desktop app (docs/27_DESKTOP_APP_PLAN.md §8). Only listed inside
 * the Windows app. The close, login and hotkey settings live in the shell, so
 * they load from it when the page opens; the snap-layouts switch is a local
 * browser preference.
 */
export function DesktopSettingsSection() {
  const state = useSyncExternalStore(
    subscribeDesktopSettings,
    getDesktopSettingsState,
    getServerDesktopSettingsState,
  );

  return (
    <div className="grid gap-4">
      <Card>
        {state.status === "ready" ? (
          <ShellSettingsRows settings={state.settings} />
        ) : (
          <p className="px-4 py-4 text-sm text-muted-foreground" role="status">
            {state.status === "loading"
              ? "Loading…"
              : "Update the desktop app to change these settings."}
          </p>
        )}
      </Card>
      <Card>
        <SnapLayoutsRow />
      </Card>
      <Card>
        <AboutRows />
      </Card>
    </div>
  );
}

function Card({ children }: { children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-[8px] border border-border/70 bg-card/45">
      {children}
    </section>
  );
}

function Row({
  title,
  description,
  note,
  children,
}: {
  title: string;
  description?: ReactNode;
  /** A quiet warning under the row. */
  note?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="border-b border-border/70 last:border-b-0">
      <div className="grid gap-2.5 px-4 py-3.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium sm:text-base">{title}</p>
          {description ? (
            <p className="mt-1 max-w-2xl text-xs leading-5 text-muted-foreground sm:text-sm">
              {description}
            </p>
          ) : null}
        </div>
        <div className="flex min-w-0 flex-wrap items-center justify-start gap-2 sm:justify-end">
          {children}
        </div>
      </div>
      {note ? (
        <p className="flex items-start gap-2 px-4 pb-3.5 text-xs leading-5 text-muted-foreground sm:text-sm">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-500" aria-hidden />
          <span>{note}</span>
        </p>
      ) : null}
    </div>
  );
}

function SwitchWithLabel({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <span className="flex items-center gap-2.5">
      <span className="text-sm text-muted-foreground" aria-hidden="true">
        {label}
      </span>
      <ToggleControl label={label} checked={checked} disabled={disabled} onChange={onChange} />
    </span>
  );
}

const buttonClass =
  "h-8 rounded-[6px] border border-input bg-background px-3 text-sm transition hover:border-ring focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-60";

function ShellSettingsRows({ settings }: { settings: DesktopSettings }) {
  const [pending, setPending] = useState<keyof DesktopSettingsPatch | null>(null);
  const [failed, setFailed] = useState(false);

  async function save(key: keyof DesktopSettingsPatch, patch: DesktopSettingsPatch) {
    setPending(key);
    setFailed(false);
    const next = await saveDesktopSettings(patch);
    setPending(null);
    // The store already holds `next`; a null result means the shell refused.
    if (!next) setFailed(true);
    return next;
  }

  return (
    <>
      <Row
        title="When I close the window"
        description="Vault stays available from the tray; Quit from the tray menu."
      >
        <SwitchWithLabel
          label="Keep Vault running in the tray"
          checked={settings.closeToTray}
          disabled={pending === "closeToTray"}
          onChange={(closeToTray) => void save("closeToTray", { closeToTray })}
        />
      </Row>
      <Row
        title="Open at login"
        description="Starts hidden in the tray when you sign in to Windows."
      >
        <SwitchWithLabel
          label="Open at login"
          checked={settings.launchAtLogin}
          disabled={pending === "launchAtLogin"}
          onChange={(launchAtLogin) => void save("launchAtLogin", { launchAtLogin })}
        />
      </Row>
      <ShortcutRow
        settings={settings}
        busy={pending === "captureShortcut"}
        onChange={(captureShortcut) => save("captureShortcut", { captureShortcut })}
      />
      {failed ? (
        <p className="px-4 py-3 text-xs text-destructive sm:text-sm" role="alert">
          Couldn&apos;t save that. Try again.
        </p>
      ) : null}
    </>
  );
}

function KeyCaps({ accelerator }: { accelerator: string }) {
  return (
    <span className="flex items-center gap-1" aria-label={accelerator.split("+").join(" plus ")}>
      {acceleratorParts(accelerator).map((part, index) => (
        <kbd
          key={`${part}-${index}`}
          aria-hidden="true"
          className="min-w-7 rounded-[5px] border border-border bg-muted/60 px-1.5 py-0.5 text-center font-sans text-xs font-medium text-foreground shadow-[0_1px_0_var(--border)]"
        >
          {part}
        </kbd>
      ))}
    </span>
  );
}

function ShortcutRow({
  settings,
  busy,
  onChange,
}: {
  settings: DesktopSettings;
  busy: boolean;
  onChange: (shortcut: string | null) => Promise<unknown>;
}) {
  const [recording, setRecording] = useState(false);
  const shortcut = settings.captureShortcut;

  // While recording, take every keystroke before the app's own shortcuts see it.
  useEffect(() => {
    if (!recording) return;

    function onKeyDown(event: KeyboardEvent) {
      if (event.repeat) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (event.key === "Escape") {
        setRecording(false);
        return;
      }
      const next = acceleratorFromKeyEvent(event);
      if (!next) return; // a lone modifier, or a key the hotkey cannot use
      setRecording(false);
      void onChange(next);
    }

    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [recording, onChange]);

  return (
    <Row
      title="Quick capture shortcut"
      description={
        recording
          ? "Press the new combination: Ctrl, Alt, Shift or Win plus a key. Esc cancels."
          : "Opens a small window to add a task from anywhere in Windows."
      }
      note={settings.captureShortcutError}
    >
      {recording ? (
        <span className="text-sm text-muted-foreground" role="status">
          Press keys…
        </span>
      ) : shortcut ? (
        <KeyCaps accelerator={shortcut} />
      ) : (
        <span className="text-sm text-muted-foreground">Off</span>
      )}
      <button
        type="button"
        className={cn(buttonClass, recording && "border-ring ring-2 ring-ring/40")}
        disabled={busy}
        onClick={() => setRecording((value) => !value)}
        onBlur={() => setRecording(false)}
      >
        {recording ? "Cancel" : shortcut ? "Change" : "Set shortcut"}
      </button>
      {shortcut && !recording ? (
        <button type="button" className={buttonClass} disabled={busy} onClick={() => void onChange(null)}>
          Turn off
        </button>
      ) : null}
    </Row>
  );
}

function SnapLayoutsRow() {
  const enabled = useSyncExternalStore(
    subscribeSnapLayoutsOnHover,
    snapLayoutsOnHoverEnabled,
    getServerSnapLayoutsOnHover,
  );
  return (
    <Row
      title="Snap layouts on hover"
      description="Resting on the maximize button opens Windows' snap layouts. It stays open until you choose or press Esc."
    >
      <SwitchWithLabel
        label="Open snap layouts on hover"
        checked={enabled}
        onChange={setSnapLayoutsOnHover}
      />
    </Row>
  );
}

type UpdateUi =
  | { step: "idle" }
  | { step: "checking" }
  | { step: "result"; result: UpdateCheckResult | null }
  | { step: "installing" }
  | { step: "install-failed"; version: string | null };

function AboutRows() {
  const [version, setVersion] = useState<string | null>(null);
  const [ui, setUi] = useState<UpdateUi>({ step: "idle" });

  useEffect(() => {
    let cancelled = false;
    void getDesktopAppInfo().then((info) => {
      if (!cancelled && info?.version) setVersion(info.version);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function check() {
    setUi({ step: "checking" });
    setUi({ step: "result", result: await checkForUpdate() });
  }

  async function install(available: string | null) {
    setUi({ step: "installing" });
    await installUpdate();
    // Only reached when the shell did not restart: the install did not happen.
    setUi({ step: "install-failed", version: available });
  }

  let status: ReactNode = null;
  let action: ReactNode = null;
  if (ui.step === "checking") status = "Checking…";
  else if (ui.step === "installing") status = "Installing and restarting…";
  else if (ui.step === "install-failed") {
    status = "Couldn't install the update. Try again in a moment.";
    action = (
      <button type="button" className={buttonClass} onClick={() => void install(ui.version)}>
        Install and restart
      </button>
    );
  } else if (ui.step === "result") {
    const { result } = ui;
    if (!result) status = "Couldn't check for updates.";
    else if (result.error) status = result.error;
    else if (result.available) {
      const named = result.version;
      status = named ? `Version ${named} is available` : "A new version is available";
      action = (
        <button type="button" className={buttonClass} onClick={() => void install(named)}>
          Install and restart
        </button>
      );
    } else status = "Vault is up to date";
  }

  const busy = ui.step === "checking" || ui.step === "installing";

  return (
    <Row
      title="About"
      description={`${version ? `Vault for Windows ${version}` : "Vault for Windows"}. Updates download in the background and install when you quit.`}
    >
      <span className="text-sm text-muted-foreground" role="status" aria-live="polite">
        {status}
      </span>
      {action}
      <button type="button" className={buttonClass} disabled={busy} onClick={() => void check()}>
        Check for updates
      </button>
    </Row>
  );
}
