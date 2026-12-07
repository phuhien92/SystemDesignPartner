/** The page zoom steps the Size setting offers, as percentages. */
export const SIZES = [100, 110, 125, 150] as const;
export type Size = (typeof SIZES)[number];
export const DEFAULT_SIZE: Size = 100;

/** A stored value that is not one of the four sizes reads as the default. */
export function normalizeSize(value: unknown): Size {
  return SIZES.find((size) => size === value) ?? DEFAULT_SIZE;
}

/** One step up or down; the steps stop at the first and last size. */
export function stepSize(current: Size, direction: 1 | -1): Size {
  const index = SIZES.indexOf(current) + direction;
  return SIZES[Math.min(SIZES.length - 1, Math.max(0, index))];
}

/**
 * A save from the settings form carries the renderer's copy of the size. The main process owns the size, so the
 * stored one wins; otherwise a form opened before a ⌘+ press would put the old size back.
 */
export function keepStoredSize<T extends { size: Size }>(incoming: T, stored: Size): T {
  return { ...incoming, size: stored };
}
