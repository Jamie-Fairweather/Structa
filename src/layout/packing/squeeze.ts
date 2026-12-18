/**
 * Squeezing the cards along one axis: each card, nearest the start first,
 * slides back toward the start until it meets the gap it keeps from a card
 * already squeezed, or from the start itself. Gaps that no one card could
 * fill close up, and everything after them moves up as one.
 */
import type { Direction } from "../../input";
import type { Spot } from "./cost";
import type { Gap } from "./gaps";

/** A line kept along the flow, seen from one of its cards: the other card, whether this one comes first, and the gap between them. */
export interface Rule {
  readonly other: number;
  readonly first: boolean;
  readonly gap: number;
}

/** What a squeeze moves and keeps to: the cards, the gaps between them, and the lines kept along the flow. */
export interface Squeezed {
  readonly spots: Spot[];
  readonly gapOf: (a: number, b: number) => Gap;
  readonly rules: readonly (readonly Rule[])[];
  readonly direction: Direction;
}

/**
 * Slides every card back along `axis` toward `start` as far as it can go:
 * no card ever moves the other way. A card keeps its gap from each card
 * squeezed before it that it isn't a gap clear of across the axis, and,
 * along the flow, stays its gap after the cards that come before it.
 */
export function squeeze({ spots, gapOf, rules, direction }: Squeezed, axis: "x" | "y", start: number): void {
  const size = axis === "x" ? "width" : "height";
  const [across, acrossSize] = axis === "x" ? (["y", "height"] as const) : (["x", "width"] as const);
  const flow = (direction === "down" ? "y" : "x") === axis;
  const order = spots.map((_, i) => i).sort((a, b) => spots[a]![axis] - spots[b]![axis] || a - b);
  const done: number[] = [];
  for (const c of order) {
    const spot = spots[c]!;
    let at = start;
    for (const o of done) {
      const other = spots[o]!;
      const gap = gapOf(c, o);
      const clearAcross = gap[across];
      const besideAcross = spot[across] < other[across] + other[acrossSize] + clearAcross && other[across] < spot[across] + spot[acrossSize] + clearAcross;
      if (besideAcross) at = Math.max(at, other[axis] + other[size] + gap[axis]);
    }
    if (flow) for (const { other, first, gap } of rules[c]!) if (!first) at = Math.max(at, spots[other]![axis] + spots[other]![size] + gap);
    spot[axis] = Math.min(spot[axis], at);
    done.push(c);
  }
}
