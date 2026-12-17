import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

const widths = {
  narrow: "max-w-3xl",
  default: "max-w-6xl",
  wide: "max-w-7xl",
  full: "max-w-none",
} as const;

/**
 * Standard frame for a workspace page. The shell gives pages no padding of
 * their own (documents manage their own measure), so every other page uses
 * this to get the same gutters whether the side panels are open or not: a
 * centered column that never runs edge to edge against a panel.
 */
export function WorkspacePage({
  width = "default",
  className,
  children,
}: {
  width?: keyof typeof widths;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      className={cn(
        "mx-auto w-full px-4 py-6 sm:px-6 lg:px-8 lg:py-8 xl:px-10",
        widths[width],
        className,
      )}
    >
      {children}
    </section>
  );
}

/**
 * The title row of a workspace page: the serif title at the weight the
 * typeface has (Instrument Serif ships only 400, so a bolder class would
 * be faked), an optional one-line description, and actions on the right.
 * Matches the Settings dialog and the new tab's greeting.
 */
export function WorkspacePageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn(
        "flex flex-wrap items-end justify-between gap-x-6 gap-y-4",
        className,
      )}
    >
      <div className="min-w-0">
        <h1 className="vault-display text-[2rem] leading-tight font-normal [overflow-wrap:anywhere] md:text-4xl">
          {title}
        </h1>
        {description ? (
          <p className="mt-1 text-[0.8125rem] leading-5 text-pretty text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </header>
  );
}
