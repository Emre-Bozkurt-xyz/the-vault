"use client";

import { useState, useTransition } from "react";
import {
  AppWindow,
  Globe,
  Laptop,
  Loader2,
  Plug,
  RefreshCw,
  Unplug,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  formatAgo,
  formatDuration,
  summarizeUsageCounts,
} from "@/lib/mcp/connected-apps-format";
import { RECENT_CALLS_PER_GRANT, type McpCallRecord } from "@/lib/mcp/usage";
import type { ConnectedApp } from "@/server/mcp-connections";
import {
  listConnectedAppsAction,
  revokeConnectedAppAction,
} from "@/server/mcp-connections-actions";

const targetIcons = { web: Globe, loopback: Laptop, app: AppWindow } as const;

const outcomeLabels: Record<McpCallRecord["outcome"], string> = {
  ok: "OK",
  error: "Error",
  rate_limited: "Rate-limited",
};

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/**
 * Settings → Connected apps: every app holding a live OAuth grant for this
 * account (Claude and other MCP clients, integrations), when it was last
 * active, what it has called recently, and a Revoke button (docs/15 Phase 4).
 */
export function ConnectedAppsSettingsSection({
  initialApps,
}: {
  initialApps: ConnectedApp[];
}) {
  const [apps, setApps] = useState(initialApps);
  const [refreshing, startRefresh] = useTransition();
  const [revoking, setRevoking] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<ConnectedApp | null>(null);
  const [error, setError] = useState<string | null>(null);

  function refresh() {
    setError(null);
    startRefresh(async () => {
      try {
        setApps(await listConnectedAppsAction());
      } catch {
        setError("Could not load connected apps. Try again.");
      }
    });
  }

  async function revoke(app: ConnectedApp) {
    setConfirming(null);
    setRevoking(app.clientId);
    setError(null);

    try {
      const result = await revokeConnectedAppAction(app.clientId);

      if (!result.ok) {
        setError("Could not revoke that app. Try again.");
        return;
      }

      setApps((current) =>
        current.filter((candidate) => candidate.clientId !== app.clientId),
      );
    } catch {
      setError("Could not revoke that app. Try again.");
    } finally {
      setRevoking(null);
    }
  }

  return (
    <div className="grid gap-4">
      <section className="border border-border/60 bg-card/45 p-4 text-card-foreground sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <Plug className="mb-4 size-6 text-primary" aria-hidden />
            <h2 className="text-lg font-semibold">Connected apps</h2>
            <p className="mt-2 max-w-prose text-sm leading-6 text-muted-foreground">
              Apps you have approved to read and edit your documents, such as
              an AI assistant connected through MCP. Revoking one ends its
              access on its next request.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={refresh}
            disabled={refreshing}
          >
            {refreshing ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <RefreshCw className="size-4" aria-hidden />
            )}
            Refresh
          </Button>
        </div>

        {error ? (
          <p
            role="alert"
            className="mt-4 border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
          >
            {error}
          </p>
        ) : null}

        {apps.length === 0 ? (
          <div className="mt-5 border border-dashed border-border/70 px-4 py-6 text-center text-sm text-muted-foreground">
            No apps are connected. When you add Vault as a connector in an AI
            assistant and approve it, it shows up here.
          </div>
        ) : (
          <ul className="mt-5 grid gap-3">
            {apps.map((app) => (
              <ConnectedAppRow
                key={app.clientId}
                app={app}
                revoking={revoking === app.clientId}
                onRevoke={() => setConfirming(app)}
              />
            ))}
          </ul>
        )}

        <p className="mt-5 text-xs leading-5 text-muted-foreground">
          Call history is kept in memory for the last {RECENT_CALLS_PER_GRANT}{" "}
          calls per app and resets when Vault restarts. It records the tool
          name, time and outcome, never what was read or written.
        </p>
      </section>

      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open) setConfirming(null);
        }}
        title={`Revoke ${confirming?.name ?? "this app"}?`}
        description="It loses access to your documents right away. To use it again you will have to connect and approve it again."
        confirmLabel="Revoke access"
        tone="destructive"
        icon={Unplug}
        onConfirm={() => {
          if (confirming) void revoke(confirming);
        }}
      />
    </div>
  );
}

function ConnectedAppRow({
  app,
  revoking,
  onRevoke,
}: {
  app: ConnectedApp;
  revoking: boolean;
  onRevoke: () => void;
}) {
  const TargetIcon = app.redirectTarget
    ? targetIcons[app.redirectTarget.kind]
    : Globe;
  const usage = app.usage;

  return (
    <li className="border border-border/60 bg-background/50 px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="min-w-0 break-words text-sm font-medium">
              {app.name ?? "Unnamed app"}
            </p>
            <Badge variant="outline" className="text-muted-foreground">
              {app.name ? "Name not verified" : "No name given"}
            </Badge>
          </div>
          {app.redirectTarget ? (
            <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
              <TargetIcon className="size-3.5 shrink-0" aria-hidden />
              <span className="break-all font-mono">{app.redirectTarget.label}</span>
            </p>
          ) : null}
          <p
            className="mt-2 text-xs leading-5 text-muted-foreground"
            suppressHydrationWarning
          >
            Connected {formatDate(app.firstConnectedAt)}
            {" · "}
            {usage ? (
              <>Last used {formatAgo(usage.lastUsedAt)}</>
            ) : app.lastTokenIssuedAt ? (
              <>
                No calls since Vault restarted; token last refreshed{" "}
                {formatAgo(Date.parse(app.lastTokenIssuedAt))}
              </>
            ) : (
              <>No recent activity</>
            )}
          </p>
          {usage ? (
            <p className="mt-1 text-xs leading-5 text-muted-foreground" suppressHydrationWarning>
              {summarizeUsageCounts(usage)} since {formatAgo(usage.trackedSince)}
            </p>
          ) : null}
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onRevoke}
          disabled={revoking}
        >
          {revoking ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <Unplug className="size-4" aria-hidden />
          )}
          Revoke
        </Button>
      </div>

      {usage && usage.recent.length > 0 ? (
        <details className="group mt-3">
          <summary className="cursor-pointer text-xs font-medium text-muted-foreground select-none hover:text-foreground">
            Recent calls ({usage.recent.length})
          </summary>
          <ol className="mt-2 grid gap-1 text-xs">
            {usage.recent.map((call, index) => (
              <li
                key={`${call.at}-${index}`}
                className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-t border-border/40 pt-1"
              >
                <span className="min-w-0 break-all font-mono text-foreground">
                  {call.tool}
                  {call.action ? (
                    <span className="text-muted-foreground"> · {call.action}</span>
                  ) : null}
                </span>
                <span className="flex items-center gap-2 text-muted-foreground" suppressHydrationWarning>
                  <span
                    className={
                      call.outcome === "ok"
                        ? undefined
                        : call.outcome === "error"
                          ? "text-destructive"
                          : "text-amber-600 dark:text-amber-300"
                    }
                  >
                    {outcomeLabels[call.outcome]}
                  </span>
                  <span>{formatDuration(call.durationMs)}</span>
                  <span>{formatAgo(call.at)}</span>
                </span>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </li>
  );
}
