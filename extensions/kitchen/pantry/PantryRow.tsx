"use client";

import { Minus, Plus } from "lucide-react";

import { cn } from "@/lib/utils";

import { freshnessLabel, isUrgent } from "../lib/freshness";
import { refOf, type PantryOp } from "../lib/ops";
import type { PantryLevel } from "../lib/pantry";
import { Ring } from "../Ring";
import { amountText, dateLine, LEVEL_FILL, LEVEL_LABEL, totalCount, type PantryRowModel } from "./shared";

function LevelGauge({ level }: { level: PantryLevel }) {
  const fill = LEVEL_FILL[level];
  return (
    <span className={cn("vault-pantry-gauge", level === "low" && "vault-pantry-gauge--low")} aria-hidden="true">
      {[1, 2, 3].map((bar) => (
        <span key={bar} className={cn("vault-pantry-gauge-bar", bar <= fill && "is-filled")} />
      ))}
    </span>
  );
}

/** One item in a location: its ring, name, date line and amount control. */
export function PantryRow({
  row,
  today,
  editable,
  onOpen,
  onOp,
}: {
  row: PantryRowModel;
  today: string;
  editable: boolean;
  onOpen: () => void;
  onOp: (ops: PantryOp[], message?: string) => void;
}) {
  const { first, batches, freshness } = row;
  const label = freshnessLabel(freshness);
  const urgent = isUrgent(freshness.state);
  const dates = dateLine(first, today, batches.length);
  const count = totalCount(batches);
  const newest = batches[batches.length - 1];

  return (
    <li className="vault-pantry-row">
      <button type="button" className="vault-pantry-row-main" onClick={onOpen}>
        <Ring freshness={freshness} />
        <span className="vault-pantry-row-text">
          <span className="vault-pantry-row-name">{first.name}</span>
          <span className="vault-pantry-row-sub">
            {first.members ? first.members.join(" · ") : dates || (freshness.state === "none" ? "no date" : "")}
            {label ? (
              <>
                {dates ? " · " : ""}
                <span className={cn(urgent && "vault-pantry-state", urgent && `vault-pantry-state--${freshness.state}`)}>{label}</span>
              </>
            ) : null}
            {first.note ? ` · ${first.note}` : ""}
          </span>
        </span>
      </button>
      {first.amount.kind === "count" && count !== null ? (
        editable ? (
          <span className="vault-pantry-stepper">
            <button
              type="button"
              aria-label={`One less ${first.name}`}
              onClick={() =>
                onOp(
                  [{ op: "use", ref: refOf(first) }],
                  first.amount.kind === "count" && first.amount.count <= 1 && batches.length === 1 ? `${first.name} used up` : undefined,
                )
              }
            >
              <Minus aria-hidden="true" />
            </button>
            <span className="vault-pantry-stepper-value">{count}</span>
            <button type="button" aria-label={`One more ${first.name}`} onClick={() => onOp([{ op: "more", ref: refOf(newest) }])}>
              <Plus aria-hidden="true" />
            </button>
          </span>
        ) : (
          <span className="vault-pantry-amount">{count}</span>
        )
      ) : first.amount.kind === "level" ? (
        <button
          type="button"
          className="vault-pantry-level"
          disabled={!editable}
          aria-label={`${first.name}: ${LEVEL_LABEL[first.amount.level]}${editable ? (first.amount.level === "low" ? ", tap to open" : ", tap for less") : ""}`}
          onClick={() => (first.amount.kind === "level" && first.amount.level === "low" ? onOpen() : onOp([{ op: "use", ref: refOf(first) }]))}
        >
          <LevelGauge level={first.amount.level} />
          <span>{LEVEL_LABEL[first.amount.level]}</span>
        </button>
      ) : first.amount.kind === "measure" ? (
        <button type="button" className="vault-pantry-amount vault-pantry-amount--button" onClick={onOpen}>
          {amountText(first.amount)}
        </button>
      ) : (
        <button type="button" className="vault-pantry-amount vault-pantry-amount--button vault-pantry-amount--quiet" onClick={onOpen}>
          Have
        </button>
      )}
    </li>
  );
}
