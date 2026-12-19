/**
 * Where lines meet a card's drawn outline, rather than its box. A line ends
 * on the box, and the painter runs it on until it meets the outline (see
 * `entry` in `shapes/outline.ts`). A diamond, a slanted box or a pill doesn't
 * fill its box: a line meets one best where its outline comes out furthest
 * on that side, at a diamond's corner or a pill's round end, which is at the
 * middle of the outline's side. The outline may sit lower in its box than
 * that, below the band a badge overhangs.
 */
import { entry, type Outline } from "../../shapes/outline";
import type { LayoutCard, PlacedCard } from "../model";
import type { Side } from "./ends";
import { STEP } from "./grid";

/**
 * How much further in from its box, or less far, a card's outline is at a
 * place along one side of the box, measured from the box's top-left
 * corner, than at the middle of the outline's side: 0 for a card with no
 * outline given, which fills its box. A slanted side is as far off either
 * way from its middle.
 */
export function offOutline(card: LayoutCard, side: Side, at: number): number {
  const { outline } = card;
  if (!outline) return 0;
  const middle = side === "top" || side === "bottom" ? outline.x + outline.width / 2 : outline.y + outline.height / 2;
  return Math.abs(depthAt(card, outline, side, at) - depthAt(card, outline, side, middle));
}

/** How far in from a card's box its outline is at a place along one side of the box. */
function depthAt(card: LayoutCard, outline: Outline, side: Side, at: number): number {
  const { width, height } = card;
  const [from, to] =
    side === "top"
      ? [{ x: at, y: -1 }, { x: at, y: 0 }]
      : side === "bottom"
        ? [{ x: at, y: height + 1 }, { x: at, y: height }]
        : side === "left"
          ? [{ x: -1, y: at }, { x: 0, y: at }]
          : [{ x: width + 1, y: at }, { x: width, y: at }];
  const met = entry({ outline }, from, to);
  if (!met) return side === "top" || side === "bottom" ? height : width;
  return side === "top" ? met.y : side === "bottom" ? height - met.y : side === "left" ? met.x : width - met.x;
}

/**
 * Whether a card's outline doesn't fill its box: on some side, a grid step
 * either side of the middle of the outline's side, it's further in or less
 * far than at the middle, as a diamond's, a slanted box's or a pill's is.
 */
export function pointed(card: LayoutCard): boolean {
  const { outline } = card;
  if (!outline) return false;
  const known = POINTED.get(card);
  if (known !== undefined) return known;
  const found = (["top", "right", "bottom", "left"] as const).some((side) => {
    const middle = side === "top" || side === "bottom" ? outline.x + outline.width / 2 : outline.y + outline.height / 2;
    return [middle - STEP, middle + STEP].some((at) => offOutline(card, side, at) > 1e-6);
  });
  POINTED.set(card, found);
  return found;
}

/** Whether each card is pointed, once worked out. */
const POINTED = new WeakMap<LayoutCard, boolean>();

/**
 * The cards with each one whose outline doesn't fill its box moved, by
 * less than a grid step each way, so that its outline's middle is on a
 * grid point: a line can then meet each side of the outline at its middle,
 * a diamond at its corners. Each goes to the nearer grid point that keeps
 * it inside the box round all the cards, so the picture doesn't grow, or
 * the nearer of the two when neither does. Cards that fill their boxes
 * stay where they are.
 */
export function middlesOnGrid<C extends LayoutCard>(cards: readonly PlacedCard<C>[]): PlacedCard<C>[] {
  const bounds = {
    x: [Math.min(...cards.map((c) => c.x)), Math.max(...cards.map((c) => c.x + c.card.width))],
    y: [Math.min(...cards.map((c) => c.y)), Math.max(...cards.map((c) => c.y + c.card.height))],
  } as const;
  /** Where a card starting at `start`, `size` long, with its middle `middle` in from its start, goes along `axis`. */
  const snap = (axis: "x" | "y", start: number, size: number, middle: number) => {
    const [low, high] = bounds[axis];
    const below = Math.floor((start + middle) / STEP + 1e-9) * STEP - middle;
    const ways = [below, below + STEP].sort((a, b) => Math.abs(a - start) - Math.abs(b - start) || a - b);
    return ways.find((at) => at >= low - 1e-9 && at + size <= high + 1e-9) ?? ways[0]!;
  };
  return cards.map((placed) => {
    const { card } = placed;
    const { outline } = card;
    if (!outline || !pointed(card)) return placed;
    return {
      ...placed,
      x: snap("x", placed.x, card.width, outline.x + outline.width / 2),
      y: snap("y", placed.y, card.height, outline.y + outline.height / 2),
    };
  });
}
