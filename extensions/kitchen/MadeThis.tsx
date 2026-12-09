"use client";

import { Minus, Plus } from "lucide-react";
import { useState } from "react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

import type { CookChoice, CookLine } from "./lib/cook";

/** A bottom sheet on phones, the standard dialog elsewhere (same as the pantry's). */
const SHEET =
  "vault-pantry-dialog max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:translate-x-0 max-sm:translate-y-0 max-sm:max-w-full max-sm:rounded-b-none max-sm:pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:max-w-lg";
const TITLE = "vault-pantry-dialog-title font-heading text-[1.6rem] font-normal leading-tight";

export type MadeThisResult = {
  choices: Array<{ line: CookLine; choice: CookChoice }>;
  leftovers: number;
};

/**
 * "I made this": what cooking took from the kitchen, each line editable or
 * skippable before anything is written. The parent mounts it fresh for each
 * opening, so the choices start from the suggestions every time.
 */
export function MadeThis({
  kitchenName,
  lines,
  defaultLeftovers,
  busy,
  onClose,
  onApply,
}: {
  kitchenName: string | null;
  lines: CookLine[];
  defaultLeftovers: number;
  busy: boolean;
  onClose: () => void;
  onApply: (result: MadeThisResult) => void;
}) {
  const [choices, setChoices] = useState<Record<string, CookChoice>>(() =>
    Object.fromEntries(lines.map((line) => [line.ref.raw, line.suggested])),
  );
  const [keepLeftovers, setKeepLeftovers] = useState(false);
  const [portions, setPortions] = useState(Math.max(1, defaultLeftovers));

  const changes = lines.filter((line) => (choices[line.ref.raw] ?? "keep") !== "keep").length;

  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className={cn(SHEET, "vault-made")}>
        <DialogTitle className={TITLE}>I made this</DialogTitle>
        <DialogDescription>
          {kitchenName
            ? lines.length
              ? `Here is what that took from ${kitchenName}. Change anything that's wrong.`
              : `Nothing on the card matched ${kitchenName}'s pantry.`
            : "Pick a kitchen on the card to take things off its pantry."}
        </DialogDescription>

        {lines.length > 0 ? (
          <ul className="vault-made-list">
            {lines.map((line) => {
              const choice = choices[line.ref.raw] ?? "keep";
              const options: Array<{ value: CookChoice; label: string }> = [
                { value: "keep", label: "Keep" },
                ...(line.less ? [{ value: "less" as const, label: `${line.less.label} left` }] : []),
                { value: "out", label: "Used up" },
              ];
              return (
                <li key={line.ref.raw} className="vault-made-row">
                  <div className="vault-made-text">
                    <span className="vault-made-name">{line.item.name}</span>
                    <span className="vault-made-sub">
                      {line.now ? `${line.now} now · ` : ""}
                      {line.ingredient.text}
                    </span>
                  </div>
                  <div className="vault-ingredients-segment" role="group" aria-label={`${line.item.name} after cooking`}>
                    {options.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={choice === option.value}
                        className={cn(choice === option.value && "is-active")}
                        onClick={() => setChoices((current) => ({ ...current, [line.ref.raw]: option.value }))}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}

        {kitchenName ? (
          <div className="vault-made-leftovers">
            <label className="vault-made-check">
              <input type="checkbox" checked={keepLeftovers} onChange={(event) => setKeepLeftovers(event.target.checked)} />
              <span>Keep leftovers</span>
            </label>
            {keepLeftovers ? (
              <div className="vault-ingredients-stepper">
                <button type="button" aria-label="Fewer portions" disabled={portions <= 1} onClick={() => setPortions((value) => Math.max(1, value - 1))}>
                  <Minus aria-hidden="true" />
                </button>
                <span className="vault-ingredients-stepper-value">{portions}</span>
                <button type="button" aria-label="More portions" disabled={portions >= 50} onClick={() => setPortions((value) => Math.min(50, value + 1))}>
                  <Plus aria-hidden="true" />
                </button>
                <span className="vault-ingredients-stepper-label">{portions === 1 ? "portion" : "portions"}</span>
              </div>
            ) : null}
          </div>
        ) : null}

        <button
          type="button"
          className="vault-pantry-primary"
          disabled={busy}
          onClick={() =>
            onApply({
              choices: lines.map((line) => ({ line, choice: choices[line.ref.raw] ?? "keep" })),
              leftovers: kitchenName && keepLeftovers ? portions : 0,
            })
          }
        >
          {kitchenName && (changes > 0 || keepLeftovers)
            ? `Update ${kitchenName}${changes ? ` · ${changes} change${changes === 1 ? "" : "s"}` : ""}`
            : "Just log it"}
        </button>
      </DialogContent>
    </Dialog>
  );
}
