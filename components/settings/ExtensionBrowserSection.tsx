"use client";

import { OpenExtensionSettingsButton } from "@/components/settings/OpenExtensionSettingsButton";
import { Button } from "@/components/ui/button";
import { setUserExtensionEnabledAction } from "@/server/user-settings-actions";
import type { ExtensionCard } from "@/components/settings/settings-data";

type ExtensionBrowserSectionProps = {
  extensions: readonly ExtensionCard[];
};

/**
 * The single Extensions page: every built-in extension, with enable/disable.
 *
 * This used to be two pages — a browser and an "installed" filter of the same
 * list. Settings are no longer previewed here either: each enabled extension that
 * declares settings gets its own page in the Extensions group, and "Settings"
 * jumps straight to it.
 */
export function ExtensionBrowserSection({
  extensions,
}: ExtensionBrowserSectionProps) {
  return (
    <div className="divide-y divide-border/60 border-t border-border/60">
      {extensions.map((extension) => {
        const { enabled, contributionLabels, hasSettings } = extension;

        return (
          <article
            key={extension.id}
            className="grid grid-cols-1 items-start gap-x-5 gap-y-3 py-5 @xl:grid-cols-[minmax(0,1fr)_auto]"
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <h3 className="text-[0.9375rem] font-medium">
                  {extension.name}
                </h3>
                <span className="text-xs text-muted-foreground">
                  v{extension.version}
                  {extension.category && ` · ${extension.category}`}
                </span>
              </div>
              {extension.description && (
                <p className="mt-1 text-[0.8125rem] leading-5 text-muted-foreground">
                  {extension.description}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {enabled && hasSettings && (
                <OpenExtensionSettingsButton extensionId={extension.id} />
              )}
              <form action={setUserExtensionEnabledAction}>
                <input type="hidden" name="extensionId" value={extension.id} />
                <input type="hidden" name="enabled" value={String(!enabled)} />
                <Button
                  type="submit"
                  size="sm"
                  variant={enabled ? "outline" : "secondary"}
                  aria-label={`${enabled ? "Disable" : "Enable"} ${extension.name}`}
                >
                  {enabled ? "Disable" : "Enable"}
                </Button>
              </form>
            </div>

            <dl className="col-span-full grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs leading-4 text-muted-foreground [overflow-wrap:anywhere]">
              <dt className="text-foreground/80">Permissions</dt>
              <dd>
                {extension.permissions.join(", ") || "No special permissions"}
              </dd>
              <dt className="text-foreground/80">Contributes</dt>
              <dd>{contributionLabels.join(", ") || "Metadata only"}</dd>
              <dt className="sr-only">Extension ID</dt>
              <dd className="col-span-full mt-0.5 font-mono text-[0.6875rem]">
                {extension.id} · {enabled ? "Enabled" : "Disabled"}
              </dd>
            </dl>
          </article>
        );
      })}
    </div>
  );
}
