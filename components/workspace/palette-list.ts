// How the command palette's list is ordered and picked from, apart from React
// so it is unit-testable.

/**
 * `items` with each group together, groups in order of first appearance and
 * items in their own order within one. A grouped list is drawn that way, so
 * indexing this order is what makes the arrow keys follow the screen.
 */
export function orderByGroup<T>(items: readonly T[], groupOf: (item: T) => string): T[] {
  const groups = new Map<string, T[]>();

  for (const item of items) {
    const label = groupOf(item);
    const group = groups.get(label);

    if (group) {
      group.push(item);
    } else {
      groups.set(label, [item]);
    }
  }

  return [...groups.values()].flat();
}

export type PointerPosition = { x: number; y: number };

/**
 * Whether the pointer itself moved since it was last seen. A list scrolling
 * under a resting pointer puts a new row beneath it, which must not take the
 * selection from the keyboard; so a first sighting only records where the
 * pointer is.
 */
export function pointerMoved(last: PointerPosition | null, next: PointerPosition): boolean {
  return last !== null && (last.x !== next.x || last.y !== next.y);
}
