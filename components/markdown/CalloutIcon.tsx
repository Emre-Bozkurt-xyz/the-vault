"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Callout icon with Obsidian-style `--callout-icon` support.
 *
 * The built-in icon (chosen by callout type) is rendered on the server and as
 * the initial client render, so SSR and no-JS surfaces always show a correct
 * icon and there is no hydration mismatch. After mount, a client effect reads
 * the *computed* `--callout-icon` custom property — which a CSS snippet may set
 * per `data-callout` type — and, when it names a different Lucide icon, swaps
 * the SVG in. This mirrors how Obsidian resolves `--callout-icon`.
 *
 * Safety: the snippet compiler rejects any value containing `<`/`>`, so the
 * raw-`<svg>` form Obsidian also accepts can never reach us — only the
 * `lucide-<name>` form survives, and unknown names are ignored. No SVG or
 * markup from a snippet is ever injected: the icon is Vault's own SVG
 * (`/api/icons/lucide/<name>`), drawn as a CSS mask in the text colour.
 *
 * The icon comes from that route rather than `lucide-react/dynamic`, whose
 * map of ~2,000 lazy imports made every document route build a chunk per
 * icon (a 12 GB first compile in development) for a feature few use.
 */

const lucideIconPattern = /^lucide-([a-z0-9]+(?:-[a-z0-9]+)*)$/;

/** Icons this tab has asked the server for: whether each exists. */
const iconAvailability = new Map<string, Promise<boolean>>();

function iconUrl(name: string) {
  return `/api/icons/lucide/${name}`;
}

function iconExists(name: string) {
  let known = iconAvailability.get(name);
  if (!known) {
    known = fetch(iconUrl(name)).then((response) => response.ok, () => false);
    iconAvailability.set(name, known);
  }
  return known;
}

/** Parse a computed `--callout-icon` value into a Lucide icon name. */
function parseLucideIconName(rawValue: string): string | null {
  const value = rawValue
    .trim()
    .replace(/^["']|["']$/g, "")
    .trim()
    .toLowerCase();
  const match = lucideIconPattern.exec(value);

  if (!match) {
    return null;
  }

  return match[1];
}

export function CalloutIcon({
  fallbackIconName,
  children,
}: {
  /** The built-in icon's `lucide-*` marker, e.g. `lucide-pencil`. */
  fallbackIconName: string;
  /**
   * The built-in icon element for this callout type, rendered by the (possibly
   * server) parent and shown for SSR / no-JS / while a custom icon loads. Passed
   * as children (a serializable node) rather than a component, so this client
   * component works when its parent renders as a Server Component.
   */
  children: ReactNode;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [customIconName, setCustomIconName] = useState<string | null>(null);

  useEffect(() => {
    const element = ref.current;

    if (!element) {
      return;
    }

    let current = 0;
    const resolve = () => {
      const raw = getComputedStyle(element).getPropertyValue("--callout-icon");
      const name = parseLucideIconName(raw);
      const request = ++current;
      // Only override when a snippet named a different icon than the built-in,
      // and only once the server has it (unknown names keep the built-in).
      if (!name || `lucide-${name}` === fallbackIconName) {
        setCustomIconName(null);
        return;
      }
      void iconExists(name).then((exists) => {
        if (request === current) setCustomIconName(exists ? name : null);
      });
    };

    resolve();

    // Re-resolve when the author's snippet scope/<style> is toggled on or off
    // (the viewer "Custom styling" pill mutates the canvas), so a custom icon
    // reverts to the built-in along with the rest of the snippet styling.
    const scope = element.closest(
      "[data-vault-snippet-scope], .vault-document-canvas",
    );

    if (!scope) {
      return;
    }

    const observer = new MutationObserver(resolve);
    observer.observe(scope, {
      attributes: true,
      attributeFilter: ["data-vault-snippet-scope"],
      childList: true,
    });

    return () => observer.disconnect();
  }, [fallbackIconName]);

  return (
    <span
      ref={ref}
      className="callout-icon"
      data-callout-icon={customIconName ? `lucide-${customIconName}` : fallbackIconName}
      aria-hidden="true"
    >
      {customIconName ? (
        <span
          className="inline-block size-5 bg-current"
          style={{
            maskImage: `url(${iconUrl(customIconName)})`,
            WebkitMaskImage: `url(${iconUrl(customIconName)})`,
            maskSize: "contain",
            maskRepeat: "no-repeat",
            maskPosition: "center",
          }}
        />
      ) : (
        children
      )}
    </span>
  );
}
