"use client";

import { LayoutDashboard } from "lucide-react";
import { useEffect, useState } from "react";

import type { BlockProps } from "@/lib/extension-api";
import { navigateWorkspace, showToast, useExtensionAction } from "@/lib/extension-api/react";

import { Button } from "./ui";

/**
 * "Set up the Food page" (docs/33_KITCHEN_POLISH_PLAN.md §4.8): a quiet offer
 * for an empty state, shown only while Kitchen is on, a food folder is set and
 * its hub document (the one titled like the folder) has no dashboard yet. It
 * adds the dashboard under whatever the document says and opens it; it never
 * replaces text. The server checks the folder and the edit permission.
 */
export function FoodPageOffer({ ctx }: { ctx: BlockProps["ctx"] }) {
  const status = useExtensionAction(ctx, "vault.kitchen.foodPageStatus");
  const setUp = useExtensionAction(ctx, "vault.kitchen.setUpFoodPage");
  const [offer, setOffer] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!ctx.enabled || ctx.surface !== "workspace") return;
    let cancelled = false;
    void status({}).then((outcome) => {
      if (!cancelled && outcome.ok) setOffer(Boolean((outcome.data as { offer?: boolean } | undefined)?.offer));
    });
    return () => {
      cancelled = true;
    };
  }, [ctx.enabled, ctx.surface, status]);

  if (!offer) return null;

  const run = async () => {
    setBusy(true);
    const outcome = await setUp({});
    setBusy(false);
    if (!outcome.ok) {
      showToast({ message: outcome.error, tone: "error" });
      return;
    }
    setOffer(false);
    const documentId = (outcome.data as { documentId?: string } | undefined)?.documentId;
    showToast({ message: outcome.message ?? "Food page set up" });
    if (documentId) navigateWorkspace(`/docs/${documentId}`);
  };

  return (
    <p className="vault-food-offer">
      <span>Your Food page can show every kitchen, what to use soon and what to cook.</span>
      <Button disabled={busy} onClick={() => void run()}>
        <LayoutDashboard aria-hidden="true" />
        Set up the Food page
      </Button>
    </p>
  );
}
