"use client";

import { useState, useTransition } from "react";
import { ExternalLink } from "lucide-react";

import { Button, buttonVariants } from "@/components/ui/button";
import type { DesktopScheme } from "@/lib/desktop/login-code";

import { approveDesktopSignInAction } from "./actions";

type Status =
  | { kind: "ask" }
  | { kind: "opened"; deepLink: string }
  | { kind: "cancelled" }
  | { kind: "failed"; message: string };

/**
 * The consent step of desktop sign-in. Continue asks the server action for the
 * deep link and opens it with `window.location.href` (a form POST redirecting
 * to a custom scheme would be blocked by `form-action 'self'`). The link lives
 * only in memory and in the fallback button's `href`.
 */
export function ConnectConsent({
  challenge,
  state,
  scheme,
  accountLabel,
}: {
  challenge: string;
  state: string;
  scheme: DesktopScheme;
  accountLabel: string;
}) {
  const [status, setStatus] = useState<Status>({ kind: "ask" });
  const [pending, startTransition] = useTransition();

  function approve() {
    startTransition(async () => {
      try {
        const result = await approveDesktopSignInAction({ challenge, state, scheme });
        if (!result.ok) {
          setStatus({
            kind: "failed",
            message:
              result.reason === "busy"
                ? "Too many sign-in attempts. Wait a few minutes, then start again from the Vault app."
                : "This sign-in link isn't valid. Start again from the Vault app.",
          });
          return;
        }
        setStatus({ kind: "opened", deepLink: result.deepLink });
        window.location.href = result.deepLink;
      } catch {
        setStatus({
          kind: "failed",
          message: "Something went wrong. Start again from the Vault app.",
        });
      }
    });
  }

  if (status.kind === "opened") {
    return (
      <>
        <h1 className="text-2xl font-semibold tracking-tight">Vault should have opened</h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          You can close this tab. If nothing happened, open the app below. The link
          works once and only for about a minute.
        </p>
        <a href={status.deepLink} className={buttonVariants({ className: "mt-8 w-full" })}>
          <ExternalLink className="size-4" />
          Open Vault
        </a>
      </>
    );
  }

  if (status.kind === "cancelled") {
    return (
      <>
        <h1 className="text-2xl font-semibold tracking-tight">Sign-in cancelled</h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          The Vault app was not signed in. You can close this tab.
        </p>
      </>
    );
  }

  if (status.kind === "failed") {
    return (
      <>
        <h1 className="text-2xl font-semibold tracking-tight">Couldn&apos;t sign in</h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">{status.message}</p>
      </>
    );
  }

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">
        Sign in to the Vault desktop app as{" "}
        <span className="wrap-anywhere">{accountLabel}</span>?
      </h1>
      <p className="mt-3 text-sm leading-6 text-muted-foreground">
        The Vault app on this computer asked to sign in. If you didn&apos;t just click
        Sign in in the app, cancel.
      </p>
      <div className="mt-8 grid gap-3 sm:grid-cols-2">
        <Button
          type="button"
          variant="outline"
          className="w-full"
          disabled={pending}
          onClick={() => setStatus({ kind: "cancelled" })}
        >
          Cancel
        </Button>
        <Button type="button" className="w-full" disabled={pending} onClick={approve}>
          Continue
        </Button>
      </div>
    </>
  );
}
