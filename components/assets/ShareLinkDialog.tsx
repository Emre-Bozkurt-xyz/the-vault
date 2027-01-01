"use client";

import { useEffect, useRef, useState } from "react";
import { Eye, Globe2 } from "lucide-react";

import { FolderPeople, InviteLinkRow, useFolderSharing } from "@/components/assets/FolderPeopleSection";
import { LinkMenuEnd, ShareLinkRow } from "@/components/assets/ShareDialogParts";
import { useCopyLink } from "@/components/assets/useCopyLink";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenuCheckboxItem,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { dispatchAssetsChanged } from "@/lib/asset-events";
import { showWorkspaceToast } from "@/lib/workspace-toast";

export type ShareTarget = {
  kind: "folder" | "asset";
  id: string;
  name: string;
  /** Files only: listed in the owner's public gallery. */
  listed?: boolean;
  /** Files only: lists or unlists it; throws with the server's message. */
  onListedChange?: (listed: boolean) => Promise<void>;
};

type ShareLink = {
  id: string;
  path: string;
  allowDownload: boolean;
  expiresAt: string | null;
  expired: boolean;
  lastViewedAt: string | null;
};

const EXPIRY_OPTIONS: [string, string][] = [
  ["never", "Never"],
  ["1", "In 1 day"],
  ["7", "In 7 days"],
  ["30", "In 30 days"],
];

const shortDate = (date: string) =>
  new Date(date).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/**
 * "Share…" for a media folder or file. A folder can be shared with people, who
 * see it in their own library and, as editors, add to it (docs/39). Either can
 * have a view link: anyone with it can look on a stripped-down page, no account
 * needed. Each thing that can be shared is one row; its settings are in the
 * row's menu and save as they change.
 */
export function ShareLinkDialog({
  target,
  onOpenChange,
}: {
  target: ShareTarget | null;
  onOpenChange: (open: boolean) => void;
}) {
  const popupRef = useRef<HTMLDivElement>(null);
  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      {/* Focus starts on the dialog: on the search field it would open the list
          of friends over everything. It scrolls only on a very short screen,
          since scrolling would cut that list off. */}
      <DialogContent
        ref={popupRef}
        initialFocus={popupRef}
        className="grid-cols-[minmax(0,1fr)] gap-5 [@media(max-height:34rem)]:max-h-[94dvh] [@media(max-height:34rem)]:overflow-y-auto"
      >
        {target ? (
          <>
            <DialogHeader>
              <DialogTitle className="break-words">Share “{target.name}”</DialogTitle>
            </DialogHeader>
            {target.kind === "folder" ? (
              <FolderSharing key={target.id} target={target} />
            ) : (
              <div key={target.id} className="grid grid-cols-[minmax(0,1fr)] gap-4">
                <ViewLinkRow target={target} />
                {target.onListedChange ? (
                  <GalleryRow listed={target.listed ?? false} onChange={target.onListedChange} />
                ) : null}
              </div>
            )}
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function FolderSharing({ target }: { target: ShareTarget }) {
  const state = useFolderSharing(target.id);
  return (
    <>
      <FolderPeople state={state} />
      <section aria-label="Links" className="grid grid-cols-[minmax(0,1fr)] gap-4 border-t border-border/60 pt-5">
        <InviteLinkRow state={state} />
        <ViewLinkRow target={target} />
      </section>
    </>
  );
}

/** The link that lets anyone look, without an account. */
function ViewLinkRow({ target }: { target: ShareTarget }) {
  const [link, setLink] = useState<ShareLink | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { copied, copy } = useCopyLink();
  const targetKey = target.kind === "folder" ? "folderId" : "assetId";
  const query = `${targetKey}=${target.id}`;

  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/assets/share-links?${query}`)
      .then((response) => {
        if (!response.ok) throw new Error();
        return response.json();
      })
      .then((payload: { link?: ShareLink | null }) => {
        if (!cancelled) setLink(payload.link ?? null);
      })
      .catch(() => {
        if (!cancelled) setError("Could not load the view link.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [query]);

  async function call(path: string, init: RequestInit) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(path, {
        ...init,
        headers: init.body ? { "Content-Type": "application/json" } : undefined,
      });
      const payload = (await response.json().catch(() => null)) as { link?: ShareLink; error?: string } | null;
      if (!response.ok) throw new Error(payload?.error ?? "Something went wrong.");
      dispatchAssetsChanged();
      if (payload?.link) setLink(payload.link);
      return payload;
    } catch (callError) {
      setError(callError instanceof Error ? callError.message : "Something went wrong.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  const save = (settings: { allowDownload: boolean; expiresInDays: number | null }) =>
    call("/api/assets/share-links", {
      method: "POST",
      body: JSON.stringify({ [targetKey]: target.id, ...settings }),
    });

  async function create() {
    const payload = await save({ allowDownload: true, expiresInDays: null });
    if (payload?.link) await copy(payload.link.path, { automatic: true });
  }

  async function replace(current: ShareLink) {
    const payload = await call(`/api/assets/share-links/${current.id}/reset`, { method: "POST" });
    if (payload?.link) await copy(payload.link.path, { automatic: true });
  }

  async function turnOff(current: ShareLink) {
    if (await call(`/api/assets/share-links/${current.id}`, { method: "DELETE" })) setLink(null);
  }

  const detail = !link
    ? "Anyone can look, no account needed."
    : link.expired
      ? `Expired${link.expiresAt ? ` ${shortDate(link.expiresAt)}` : ""}. Choose a new expiry to turn it back on.`
      : [
          "Anyone can look, no account needed.",
          link.expiresAt ? `Expires ${shortDate(link.expiresAt)}.` : null,
          link.allowDownload ? null : "No downloads.",
        ]
          .filter(Boolean)
          .join(" ");

  return (
    <div className="grid gap-2">
      <ShareLinkRow
        icon={Eye}
        name="View link"
        detail={detail}
        warning={link?.expired}
        on={link !== null}
        disabled={busy || loading}
        copied={copied}
        copyDisabled={link?.expired}
        onCreate={() => void create()}
        onCopy={() => link && void copy(link.path)}
        menu={
          link ? (
            <>
              <DropdownMenuCheckboxItem
                className="py-1.5"
                checked={link.allowDownload}
                closeOnClick
                // On an expired link, saving would set a new expiry and quietly
                // revive it; reviving is an explicit expiry choice below.
                disabled={link.expired}
                onCheckedChange={(allowDownload: boolean) =>
                  void save({ allowDownload, expiresInDays: remainingDays(link.expiresAt) })
                }
              >
                <span>
                  <span className="block">Allow downloads</span>
                  <span className="block text-xs text-muted-foreground">Originals, with any location saved in them.</span>
                </span>
              </DropdownMenuCheckboxItem>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuLabel>Expires</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={link.expiresAt ? null : "never"}
                  onValueChange={(value: string) =>
                    void save({
                      allowDownload: link.allowDownload,
                      expiresInDays: value === "never" ? null : Number(value),
                    })
                  }
                >
                  {EXPIRY_OPTIONS.map(([value, label]) => (
                    <DropdownMenuRadioItem key={value} value={value} closeOnClick className="py-1.5">
                      {label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
              <LinkMenuEnd onReplace={() => void replace(link)} onTurnOff={() => void turnOff(link)} />
              <DropdownMenuSeparator />
              <p className="px-1.5 py-1 text-xs text-muted-foreground">
                {link.lastViewedAt ? `Last opened ${shortDate(link.lastViewedAt)}` : "Not opened yet"}
              </p>
            </>
          ) : null
        }
      />
      {error ? (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The other way a file is seen outside Vault: listed in the owner's public
 * gallery (and readable by anyone with its plain link), independent of the
 * view link above.
 */
function GalleryRow({
  listed: initialListed,
  onChange,
}: {
  listed: boolean;
  onChange: (listed: boolean) => Promise<void>;
}) {
  const [listed, setListed] = useState(initialListed);
  const [saving, setSaving] = useState(false);

  async function toggle(next: boolean) {
    // Show the change at once; put it back if the save fails.
    setListed(next);
    setSaving(true);
    try {
      await onChange(next);
      showWorkspaceToast({
        message: next ? "Listed in your public gallery." : "Removed from your public gallery.",
        durationMs: 2500,
      });
    } catch (error) {
      setListed(!next);
      showWorkspaceToast({
        message: error instanceof Error ? error.message : "Could not change the gallery listing.",
        tone: "error",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <label className="flex items-center gap-3">
      <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
        <Globe2 className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">Public gallery</span>
        <span className="block text-xs text-muted-foreground">Listed on your gallery page for anyone to see.</span>
      </span>
      <input
        type="checkbox"
        className="size-4 shrink-0 accent-foreground"
        checked={listed}
        disabled={saving}
        onChange={(event) => void toggle(event.target.checked)}
      />
    </label>
  );
}

/** Days left on an expiry, rounded up, so saving another setting keeps it. */
function remainingDays(expiresAt: string | null) {
  if (!expiresAt) return null;
  const days = Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 86_400_000);
  return Math.min(365, Math.max(1, days));
}
