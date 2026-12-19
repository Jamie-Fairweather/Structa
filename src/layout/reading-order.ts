/**
 * The reading order the compact layout keeps from ELK's arrangement: which
 * card of each line comes first along the flow, for the lines that have to
 * keep it.
 */
import type { Box } from "../geometry";
import type { Direction } from "../input";
import { boxOf } from "./geometry";
import { turnedRound } from "./hints";
import type { LayoutCard, LayoutLine, Scene } from "./model";

/** One line's two cards along the flow: the one that comes first, and the one after it. */
export interface Ordered {
  readonly first: number;
  readonly then: number;
  /**
   * For blocks packed in place of cards, such as areas' boxes: how far
   * inside their blocks, along the flow, the line's own cards sit, the
   * first card's end before its block's end and the other card's start
   * after its block's start. The two blocks may come that much nearer
   * along the flow than two cards would, as long as the cards keep their
   * order. None for cards.
   */
  readonly inset?: number;
}

export interface ReadingOrder {
  readonly direction: Direction;
  /** Each line's cards in order along the flow, by the line's index: none for a line that may go any way. */
  readonly kept: readonly (Ordered | undefined)[];
  /**
   * By the line's index, whether it runs back against the flow and would
   * rather meet its cards on their sides across it, so it runs round the
   * side, clear of the lines along the flow, as a flowchart's loop back
   * does. None when the diagram's type doesn't ask for it.
   */
  readonly back?: readonly boolean[];
}

/**
 * The reading order in ELK's arrangement. A line whose direction means
 * something, such as a child's to its parent or a call, keeps its cards in
 * the order ELK ran it with the flow: its `to` card after its `from` card,
 * or before it for a line laid out `to` first. A line ELK turned round to
 * break a loop runs back against the flow, and a free line, such as an
 * association, says nothing about where its cards go: both may go any way,
 * and so may a line from a card to itself. So does a line that a
 * placement hint turns round, closing a loop at a card placed at the edge
 * the flow starts or ends at (see `hints.ts`). With `backBeside`, the lines
 * that run back against the flow are marked to meet their cards on the
 * sides across it when they can.
 */
export function readingOrder(scene: Scene<LayoutCard, LayoutLine, unknown>, direction: Direction, backBeside = false): ReadingOrder {
  const { cards } = scene;
  const turned = turnedRound(
    cards.map(({ card }) => card),
    scene.lines.map(({ line }) => line),
    direction,
  );
  // A note's connector is an aside: it says nothing about where its cards go.
  const loose = (line: LayoutLine) => line.free || line.from === line.to || cards[line.from]!.card.note || cards[line.to]!.card.note;
  const kept = scene.lines.map(({ line }, i): Ordered | undefined => {
    if (loose(line) || turned[i]) return undefined;
    const [first, then] = line.toFirst ? [line.to, line.from] : [line.from, line.to];
    const [a, b] = [alongFlow(boxOf(cards[first]!), direction), alongFlow(boxOf(cards[then]!), direction)];
    return a.end <= b.start ? { first, then } : undefined;
  });
  if (!backBeside) return { direction, kept };
  return { direction, kept, back: scene.lines.map(({ line }, i) => !loose(line) && !kept[i]) };
}

/** Where a box starts and ends along the flow: top to bottom going down, left to right going right. */
export function alongFlow(box: Box, direction: Direction): { start: number; end: number } {
  return direction === "down" ? { start: box.y, end: box.y + box.height } : { start: box.x, end: box.x + box.width };
}
