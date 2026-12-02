"use client";

import { useState } from "react";
import { ExternalLink } from "lucide-react";

import { Button } from "@/components/ui/button";
import { desktopSignInStart } from "@/lib/desktop/sign-in";

type Status = "idle" | "starting" | "started" | "unavailable";

/**
 * The desktop app's only sign-in control: asks the shell to open the system
 * browser at `/desktop/connect` (docs/27_DESKTOP_APP_PLAN.md §5).
 */
export function DesktopSignInButton() {
  const [status, setStatus] = useState<Status>("idle");

  async function start() {
    setStatus("starting");
    setStatus(await desktopSignInStart());
  }

  return (
    <div className="grid gap-3">
      <Button type="button" className="w-full" onClick={start} disabled={status === "starting"}>
        <ExternalLink className="size-4" />
        Sign in with your browser
      </Button>
      <p className="text-xs leading-5 text-muted-foreground" aria-live="polite">
        {status === "started"
          ? "Finish signing in in your browser, then come back here."
          : status === "unavailable"
            ? "This only works in the Vault desktop app."
            : "Your browser will open to finish signing in."}
      </p>
    </div>
  );
}
