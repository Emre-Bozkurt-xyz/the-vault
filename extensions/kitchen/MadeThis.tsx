"use client";

import { useState } from "react";

import type { CookChoice, CookLine } from "./lib/cook";
import { Button, Segmented, Sheet, Stepper } from "./ui";
import { capitalize } from "./ui/words";

export type MadeThisResult = {
  choices: Array<{ line: CookLine; choice: CookChoice }>;
  leftovers: number;
};

/**
 * "I made this": what cooking took from the kitchen, each line editable or
 * skippable before anything is written (docs/33_KITCHEN_POLISH_PLAN.md §4.7).
 * Keep is the default unless the arithmetic is certain; leftovers are a
 * stepper (0 = none). The parent mounts it fresh for each opening, so the
 * choices start from the suggestions every time.
 */
export function MadeThis({
  kitchenName,
  lines,
  busy,
  onClose,
  onApply,
}: {
  kitchenName: string | null;
  lines: CookLine[];
  busy: boolean;
  onClose: () => void;
  onApply: (result: MadeThisResult) => void;
}) {
  const [choices, setChoices] = useState<Record<string, CookChoice>>(() =>
    Object.fromEntries(lines.map((line) => [line.ref.raw, line.suggested])),
  );
  const [portions, setPortions] = useState(0);

  const changes = lines.filter((line) => (choices[line.ref.raw] ?? "keep") !== "keep").length;
  const updates = Boolean(kitchenName) && (changes > 0 || portions > 0);

  return (
    <Sheet
      open
      onClose={onClose}
      title="I made this"
      className="vault-made"
      subtitle={
        kitchenName
          ? lines.length
            ? `What that took from ${kitchenName}. Change anything that's wrong.`
            : `Nothing on the card matched ${kitchenName}'s pantry.`
          : "Pick a kitchen on the card to take things off its pantry."
      }
      footer={
        <Button
          variant="primary"
          block
          disabled={busy}
          onClick={() =>
            onApply({
              choices: lines.map((line) => ({ line, choice: choices[line.ref.raw] ?? "keep" })),
              leftovers: kitchenName ? portions : 0,
            })
          }
        >
          {updates ? `Update ${kitchenName}${changes ? ` · ${changes} change${changes === 1 ? "" : "s"}` : ""}` : "Just log it"}
        </Button>
      }
    >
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
                  <span className="vault-made-name">{capitalize(line.item.name)}</span>
                  <span className="vault-made-sub">
                    {line.now ? `${line.now} now · ` : ""}
                    {line.ingredient.text}
                  </span>
                </div>
                <Segmented
                  label={`${capitalize(line.item.name)} after cooking`}
                  value={choice}
                  options={options}
                  onChange={(value) => setChoices((current) => ({ ...current, [line.ref.raw]: value }))}
                />
              </li>
            );
          })}
        </ul>
      ) : null}

      {kitchenName ? (
        <div className="vault-made-leftovers">
          <span className="vault-made-leftovers-label">
            Leftovers
            <span className="vault-made-sub">{portions === 0 ? "None to put away" : `${portions} ${portions === 1 ? "portion" : "portions"} to the fridge`}</span>
          </span>
          <Stepper
            value={portions === 0 ? "None" : portions}
            lessLabel="Fewer portions"
            moreLabel="More portions"
            canLess={portions > 0}
            canMore={portions < 50}
            onLess={() => setPortions((value) => Math.max(0, value - 1))}
            onMore={() => setPortions((value) => Math.min(50, value + 1))}
          />
        </div>
      ) : null}
    </Sheet>
  );
}
