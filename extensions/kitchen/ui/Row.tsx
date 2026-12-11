import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export type RowProps = {
  /** Before the title: a ring, a checkbox. */
  leading?: ReactNode;
  title: ReactNode;
  /** The second line, only when it says something. */
  detail?: ReactNode;
  /** After the text: an amount, a stepper, a menu. Stays separately tappable. */
  trailing?: ReactNode;
  /** Short text at the end of the open button ("2 L", "Low"): part of the tap, not a control. */
  meta?: ReactNode;
  /** With `onOpen`: the button is a toggle in this state (a shopping-list tick). */
  pressed?: boolean;
  /** Makes the leading part, title and detail one button. */
  onOpen?: () => void;
  /** The open button's accessible name, when the title alone is not enough. */
  openLabel?: string;
  /** `li` (default) inside a list, `div` elsewhere. */
  as?: "li" | "div";
  className?: string;
};

/**
 * One line of a Kitchen list (docs/33_KITCHEN_POLISH_PLAN.md §4.2): at least
 * 44 px tall; the title is one line, wrapping to two and then cut with an
 * ellipsis, never wider than the list. With `onOpen` the whole row but its
 * trailing controls is one button.
 */
export function Row({ leading, title, detail, trailing, meta, pressed, onOpen, openLabel, as = "li", className }: RowProps) {
  const Tag = as;
  const text = (
    <>
      {leading ? <span className="vault-kitchen-row-leading">{leading}</span> : null}
      <span className="vault-kitchen-row-text">
        <span className="vault-kitchen-row-title">{title}</span>
        {detail ? <span className="vault-kitchen-row-detail">{detail}</span> : null}
      </span>
      {meta ? <span className="vault-kitchen-row-meta">{meta}</span> : null}
    </>
  );
  return (
    <Tag className={cn("vault-kitchen-row", className)}>
      {onOpen ? (
        <button type="button" className="vault-kitchen-row-main" aria-label={openLabel} aria-pressed={pressed} onClick={onOpen}>
          {text}
        </button>
      ) : (
        <span className="vault-kitchen-row-main">{text}</span>
      )}
      {trailing ? <span className="vault-kitchen-row-trailing">{trailing}</span> : null}
    </Tag>
  );
}
