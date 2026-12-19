/**
 * The reading order the compact layout keeps from ELK's arrangement: which
 * card of each line comes first along the flow, for the lines that have to
 * keep it.
 */
import type { Box } from "../geometry";
import type { Direction } from "../input";
import { boxOf } from "./geometry";
import type { LayoutCard, LayoutLine, Scene } from "./model";

/** One line's two cards along the flow: the one that comes first, and the one after it. */
export interface Ordered {
  readonly first: number;
  readonly then: number;
}

export interface ReadingOrder {
  readonly direction: Direction;
  /** Each line's cards in order along the flow, by the line's index: none for a line that may go any way. */
  readonly kept: readonly (Ordered | undefined)[];
}

/**
 * The reading order in ELK's arrangement. A line whose direction means
 * something, such as a child's to its parent or a call, keeps its cards in
 * the order ELK ran it with the flow: its `to` card after its `from` card,
 * or before it for a line laid out `to` first. A line ELK turned round to
 * break a loop runs back against the flow, and a free line, such as an
 * association, says nothing about where its cards go: both may go any way,
 * and so may a line from a card to itself, and a line between tables, which
 * attaches at their sides wherever they are (see `line-drawing/columns.ts`).
 */
export function readingOrder(scene: Scene<LayoutCard, LayoutLine, unknown>, direction: Direction): ReadingOrder {
  const { cards } = scene;
  const kept = scene.lines.map(({ line }): Ordered | undefined => {
    if (line.free || line.ports || line.from === line.to) return undefined;
    const [first, then] = line.toFirst ? [line.to, line.from] : [line.from, line.to];
    const [a, b] = [alongFlow(boxOf(cards[first]!), direction), alongFlow(boxOf(cards[then]!), direction)];
    return a.end <= b.start ? { first, then } : undefined;
  });
  return { direction, kept };
}

/** Where a box starts and ends along the flow: top to bottom going down, left to right going right. */
export function alongFlow(box: Box, direction: Direction): { start: number; end: number } {
  return direction === "down" ? { start: box.y, end: box.y + box.height } : { start: box.x, end: box.x + box.width };
}
