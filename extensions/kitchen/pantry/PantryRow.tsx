"use client";

import { cn } from "@/lib/utils";

import { freshnessLabel, isUrgent } from "../lib/freshness";
import { refOf, type PantryOp } from "../lib/ops";
import { formatNumber } from "../lib/quantity";
import { Ring } from "../Ring";
import { Row, Stepper } from "../ui";
import { WORDS, dayWords, plural } from "../ui/words";
import { amountText, dateLine, displayName, totalCount, type PantryRowModel } from "./shared";

/**
 * One thing in a place (docs/33_KITCHEN_POLISH_PLAN.md §4.3): one line by
 * default. A ring only for a dated thing that goes off; on the right the
 * amount as it is (a stepper for a count, words for a measure or a level,
 * nothing for "have it"). A second line only for a freshness state worth
 * knowing, a note, a group's members or several batches. The whole row opens
 * the sheet; nothing on it removes anything in one tap but the stepper's
 * last minus, which says so with Undo.
 */
export function PantryRow({
  row,
  today,
  editable,
  ringColumn,
  onOpen,
  onOp,
}: {
  row: PantryRowModel;
  today: string;
  editable: boolean;
  /** Keep the ring's column (empty without one) so names line up with ringed rows. */
  ringColumn: boolean;
  onOpen: () => void;
  onOp: (ops: PantryOp[], message?: string) => void;
}) {
  const { first, batches, freshness } = row;
  const name = displayName(first.name);
  const urgent = isUrgent(freshness.state);
  const ring = row.goesOff && freshness.state !== "none";
  const count = totalCount(batches);
  const newest = batches[batches.length - 1];

  const detail: string[] = [];
  if (first.members) detail.push(first.members.join(", "));
  if (first.amount.kind === "count" && first.amount.size) detail.push(`${formatNumber(first.amount.size.value)} ${first.amount.size.unit} each`);
  // A printed date says it all ("best before yesterday", in the state's
  // colour); an estimate gives its basis and the time left ("opened 3 days
  // ago · about 2 days left"). Never both "best before today" and "use today".
  const printed = urgent && freshness.basis === "printed" && Boolean(first.dates.exp) && !first.dates.opened;
  const { exp, ...otherDates } = first.dates;
  const dates = urgent || ring ? dateLine(printed ? { ...first, dates: otherDates } : first, today, 1) : "";
  if (batches.length > 1) detail.push(plural(batches.length, "batch", "batches"));
  if (first.note) detail.push(first.note);

  const stateWords = urgent ? (printed && exp ? `best before ${dayWords(exp, today)}` : freshnessLabel(freshness)) : "";
  const showDates = urgent && (dates || stateWords);
  const words = count === null ? amountText(first.amount) : editable ? "" : formatNumber(count);
  const low = first.amount.kind === "level" && first.amount.level === "low";

  return (
    <Row
      className={cn("vault-pantry-row", urgent && "is-urgent")}
      leading={ringColumn ? <span className="vault-pantry-ring-slot">{ring ? <Ring freshness={freshness} /> : null}</span> : null}
      title={name}
      openLabel={words ? `${name}: ${words}` : name}
      onOpen={onOpen}
      detail={
        showDates || detail.length ? (
          <>
            {showDates ? (
              <>
                {dates ? `${dates} · ` : ""}
                <span className={cn("vault-pantry-state", `vault-pantry-state--${freshness.state}`)}>{stateWords}</span>
                {detail.length ? " · " : ""}
              </>
            ) : null}
            {detail.join(" · ")}
          </>
        ) : null
      }
      meta={words ? <span className={cn("vault-pantry-amount", low && "is-low")}>{words}</span> : null}
      trailing={
        editable && count !== null ? (
          <Stepper
            className="vault-pantry-stepper"
            value={formatNumber(count)}
            name={name}
            onLess={() =>
              onOp(
                [{ op: "use", ref: refOf(first) }],
                first.amount.kind === "count" && first.amount.count <= 1 ? `${name} ${WORDS.usedUp.toLowerCase()}` : undefined,
              )
            }
            onMore={() => onOp([{ op: "more", ref: refOf(newest) }])}
          />
        ) : null
      }
    />
  );
}
