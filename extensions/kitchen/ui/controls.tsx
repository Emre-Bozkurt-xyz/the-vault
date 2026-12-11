import { Check, ChevronDown, Minus, Plus } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";

import { cn } from "@/lib/utils";

/*
 * Kitchen's small controls (docs/33_KITCHEN_POLISH_PLAN.md §4.2). One height
 * scale: every control is drawn 36 px tall and takes taps over 44 px; buttons
 * for a sheet's main actions are drawn at 44 px. One text scale: 15 / 13 /
 * 11 px. Styles are in app/styles/kitchen-ui.css (`.vault-kitchen-*`), which
 * do not depend on where the control sits (sheets render in a portal).
 */

type NativeButton = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "children">;

export type ButtonVariant = "primary" | "secondary" | "quiet" | "danger";

/** A text button: `primary` for a sheet's main action, `secondary` beside it, `quiet` for a link-like one. */
export function Button({
  variant = "secondary",
  block = false,
  className,
  children,
  ...props
}: NativeButton & { variant?: ButtonVariant; block?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      className={cn("vault-kitchen-button", `vault-kitchen-button--${variant}`, block && "vault-kitchen-button--block", className)}
      {...props}
    >
      {children}
    </button>
  );
}

/** A square button with only an icon; `label` is its accessible name and tooltip. */
export function IconButton({
  label,
  active,
  className,
  children,
  ...props
}: NativeButton & { label: string; active?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn("vault-kitchen-icon-button", active && "is-active", className)}
      {...props}
    >
      {children}
    </button>
  );
}

/**
 * A small rounded label. With `onClick` it is a button, and `active` marks it
 * pressed; without, it is text. `tone` colours it for a freshness state.
 */
export function Chip({
  active,
  tone,
  dashed,
  onClick,
  className,
  children,
  ...props
}: Omit<NativeButton, "onClick"> & {
  active?: boolean;
  tone?: "soon" | "past";
  dashed?: boolean;
  onClick?: () => void;
  children: ReactNode;
}) {
  const classes = cn(
    "vault-kitchen-chip",
    active && "is-active",
    tone && `vault-kitchen-chip--${tone}`,
    dashed && "vault-kitchen-chip--dashed",
    className,
  );
  if (!onClick) return <span className={classes}>{children}</span>;
  return (
    <button type="button" className={classes} aria-pressed={active === undefined ? undefined : active} onClick={onClick} {...props}>
      {children}
    </button>
  );
}

export type SegmentedOption<T extends string> = { value: T; label: ReactNode; disabled?: boolean };

/** A row of mutually exclusive choices; each is a pressed/unpressed button. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  disabled,
  className,
}: {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T | null;
  onChange: (value: T) => void;
  /** The group's accessible name. */
  label: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("vault-kitchen-segmented", className)} role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          disabled={disabled || option.disabled}
          aria-pressed={value === option.value}
          className={cn(value === option.value && "is-active")}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** − n +, for a count. `name` makes the buttons say "One less Eggs" / "One more Eggs". */
export function Stepper({
  value,
  name,
  lessLabel,
  moreLabel,
  onLess,
  onMore,
  canLess = true,
  canMore = true,
  className,
}: {
  value: ReactNode;
  name?: string;
  lessLabel?: string;
  moreLabel?: string;
  onLess: () => void;
  onMore: () => void;
  canLess?: boolean;
  canMore?: boolean;
  className?: string;
}) {
  return (
    <span className={cn("vault-kitchen-stepper", className)}>
      <button type="button" aria-label={lessLabel ?? (name ? `One less ${name}` : "One less")} disabled={!canLess} onClick={onLess}>
        <Minus aria-hidden="true" />
      </button>
      <span className="vault-kitchen-stepper-value" aria-live="polite">
        {value}
      </span>
      <button type="button" aria-label={moreLabel ?? (name ? `One more ${name}` : "One more")} disabled={!canMore} onClick={onMore}>
        <Plus aria-hidden="true" />
      </button>
    </span>
  );
}

/**
 * A drawn checkbox over a real one (so it is a checkbox to assistive tech and
 * to `getByRole`/`getByLabel`). Give `label` (shown) or `aria-label` (not).
 */
export function Checkbox({
  checked,
  onChange,
  label,
  "aria-label": ariaLabel,
  disabled,
  className,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: ReactNode;
  "aria-label"?: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <label className={cn("vault-kitchen-checkbox", checked && "is-checked", disabled && "is-disabled", className)}>
      <span className="vault-kitchen-checkbox-box">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          aria-label={ariaLabel}
          onChange={(event) => onChange(event.target.checked)}
        />
        <Check aria-hidden="true" />
      </span>
      {label ? <span className="vault-kitchen-checkbox-label">{label}</span> : null}
    </label>
  );
}

export type SelectOption = string | { value: string; label: string };

/** A native select, drawn like the other controls. */
export function Select({
  value,
  onChange,
  options,
  label,
  placeholder,
  disabled,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<SelectOption>;
  /** The accessible name. */
  label: string;
  /** A first, empty option shown while nothing is chosen. */
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <span className={cn("vault-kitchen-select", className)}>
      <select value={value} aria-label={label} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
        {placeholder && !value ? <option value="">{placeholder}</option> : null}
        {options.map((option) => {
          const entry = typeof option === "string" ? { value: option, label: option } : option;
          return (
            <option key={entry.value} value={entry.value}>
              {entry.label}
            </option>
          );
        })}
      </select>
      <ChevronDown aria-hidden="true" />
    </span>
  );
}
