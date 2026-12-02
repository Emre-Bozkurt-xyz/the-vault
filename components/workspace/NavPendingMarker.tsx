"use client";

import { useLinkStatus } from "next/link";

/**
 * Rendered inside a `<Link>`: while the navigation that link started is on its
 * way, it leaves a `data-nav-pending` marker, so the row around the link can
 * look selected at once (`has-[[data-nav-pending]]:…`) instead of only when
 * the next page arrives.
 */
export function NavPendingMarker() {
  const { pending } = useLinkStatus();
  return pending ? <span data-nav-pending="" hidden /> : null;
}

/** Row classes that make a row containing a pending link look active. */
export const navPendingRowClass =
  "has-[[data-nav-pending]]:bg-sidebar-accent has-[[data-nav-pending]]:text-sidebar-accent-foreground";
