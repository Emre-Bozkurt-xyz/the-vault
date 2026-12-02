"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { useIsDesktop } from "@/components/desktop/use-desktop";
import { isMacPlatform, matchesBinding } from "@/lib/shortcuts/binding";
import type { ShortcutPlatform } from "@/lib/shortcuts/registry";
import {
  aliasBindings,
  resolveKeybindings,
  type KeybindingOverrides,
  type ResolvedKeybindings,
} from "@/lib/shortcuts/resolve";

const keybindingsChangedEvent = "vault:keybindings-changed";

type KeybindingsChangedDetail = {
  overrides: KeybindingOverrides;
  editorShortcutsEnabled: boolean;
};

type KeybindingsContextValue = {
  /** Effective chords for the platform in use (overrides over defaults). */
  bindings: ResolvedKeybindings;
  editorShortcutsEnabled: boolean;
  isMac: boolean;
  platform: ShortcutPlatform;
};

const KeybindingsContext = createContext<KeybindingsContextValue | null>(null);

/**
 * Notifies mounted consumers (editor, palette, toolbar) of a settings change so
 * rebindings apply without a reload. The settings section dispatches this after
 * persisting; the provider below updates its state in response.
 */
export function dispatchKeybindingsChanged(detail: KeybindingsChangedDetail) {
  if (typeof window === "undefined") {
    return;
  }
  window.dispatchEvent(
    new CustomEvent<KeybindingsChangedDetail>(keybindingsChangedEvent, {
      detail,
    }),
  );
}

export function KeybindingsProvider({
  overrides,
  editorShortcutsEnabled,
  children,
}: {
  /** The user's sparse overrides; defaults are applied here, per platform. */
  overrides: KeybindingOverrides;
  editorShortcutsEnabled: boolean;
  children: ReactNode;
}) {
  const [state, setState] = useState({ overrides, editorShortcutsEnabled });
  // The server cannot know it is the desktop app, so it renders (and the first
  // client pass hydrates) with the web defaults; this flips right after.
  const platform: ShortcutPlatform = useIsDesktop() ? "desktop" : "web";
  // Resolved post-mount to avoid an SSR/client hydration mismatch.
  const [isMac, setIsMac] = useState(false);

  useEffect(() => {
    setIsMac(isMacPlatform());
  }, []);

  // Re-sync when the server-provided props change (navigation / revalidation).
  useEffect(() => {
    setState({ overrides, editorShortcutsEnabled });
  }, [overrides, editorShortcutsEnabled]);

  useEffect(() => {
    function onChanged(event: Event) {
      if (!(event instanceof CustomEvent)) {
        return;
      }
      const detail = event.detail as KeybindingsChangedDetail | undefined;
      if (detail?.overrides) {
        setState({
          overrides: detail.overrides,
          editorShortcutsEnabled: detail.editorShortcutsEnabled,
        });
      }
    }

    window.addEventListener(keybindingsChangedEvent, onChanged);
    return () => window.removeEventListener(keybindingsChangedEvent, onChanged);
  }, []);

  const value = useMemo<KeybindingsContextValue>(
    () => ({
      bindings: resolveKeybindings(state.overrides, platform),
      editorShortcutsEnabled: state.editorShortcutsEnabled,
      isMac,
      platform,
    }),
    [state, isMac, platform],
  );

  return (
    <KeybindingsContext.Provider value={value}>
      {children}
    </KeybindingsContext.Provider>
  );
}

const fallbackValue: KeybindingsContextValue = {
  bindings: resolveKeybindings({}),
  editorShortcutsEnabled: true,
  isMac: false,
  platform: "web",
};

export function useKeybindings(): KeybindingsContextValue {
  return useContext(KeybindingsContext) ?? fallbackValue;
}

/**
 * Registers window-level handlers for global-scope shortcut ids. Skips events
 * already consumed (e.g. by the editor keymap), so an editor binding equal to a
 * global one doesn't double-fire.
 */
export function useGlobalShortcuts(handlers: Record<string, () => void>) {
  const { bindings, isMac, platform } = useKeybindings();
  const handlersRef = useRef(handlers);

  useEffect(() => {
    handlersRef.current = handlers;
  });

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented) {
        return;
      }

      for (const [id, handler] of Object.entries(handlersRef.current)) {
        const chords = [bindings[id], ...aliasBindings(id, bindings, platform)];
        if (
          chords.some(
            (chord) => chord && matchesBinding(event, chord, isMac),
          )
        ) {
          event.preventDefault();
          handler();
          return;
        }
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [bindings, isMac, platform]);
}
