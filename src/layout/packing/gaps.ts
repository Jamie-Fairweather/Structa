/**
 * The gaps packing keeps between cards: the same between any two cards,
 * and wider between two joined by a line with labels, so that the labels
 * have room on the line between them. Tables side by side keep a wider
 * gap across, for their lines' crow's feet.
 */
import type { LayoutLine } from "../model";
import type { Ordered } from "../reading-order";
import { CARD_GAP, COUNT_OFFSET, countReach, endRoom, LABEL_MARGIN } from "../spacing";
import { betweenTables, tableGap, tableRuns } from "../tables";

/** The least gap between two cards side by side, `x`, and one above the other, `y`. */
export interface Gap {
  readonly x: number;
  readonly y: number;
}

export const PLAIN_GAP: Gap = { x: CARD_GAP, y: CARD_GAP };

/**
 * The gap along the flow, `axis`, that packing keeps between the two cards
 * of a line kept in order, or of a step, `kept`: its own gap, for a step,
 * or else the gap the two cards keep, `gapOf`; less how far inside their
 * blocks the line's own cards sit, for blocks packed in place of cards
 * (see `Ordered`).
 */
export function keptGap({ first, then, inset = 0, gap }: Ordered, axis: "x" | "y", gapOf: (a: number, b: number) => Gap): number {
  return (gap ?? gapOf(first, then)[axis]) - inset;
}

/**
 * The gap between any two cards of a diagram with `lines`: PLAIN_GAP, or
 * with lines between tables, which leave and meet their tables' sides, as
 * wide across as both tables' ends need (see `tables.ts`).
 */
export function plainGap(lines: readonly LayoutLine[]): Gap {
  const across = tableGap(lines);
  return across === undefined ? PLAIN_GAP : { x: Math.max(CARD_GAP, across), y: CARD_GAP };
}

/**
 * For each card, the cards it needs a wider gap from than `plain`, by
 * index, with that gap, for a line straight across the gap to hold its
 * labels. A count sits nearer its own end than the line's other end. A
 * line's label sits on the line between its two cards, clear of their marks
 * and counts at both ends: one above the other, the gap must hold the
 * label's height and the room each end takes up along the line; side by
 * side, its width and that room. Two cards with several such lines get the
 * widest gap any of them needs.
 */
export function labelGaps(lines: readonly LayoutLine[], cardCount: number, plain: Gap = PLAIN_GAP): Map<number, Gap>[] {
  const gaps = Array.from({ length: cardCount }, () => new Map<number, Gap>());
  for (const line of lines) {
    const { label, from, to } = line;
    if (from === to || (!label && !line.fromLabel && !line.toLabel)) continue;
    const needed = (axis: "x" | "y") => {
      const counts = [line.fromLabel, line.toLabel].map((count) => (count ? COUNT_OFFSET.card + count.clear + countReach(count, axis) : 0));
      const ends = betweenTables(line) ? tableRuns(line) : endRoom(line.fromLabel, axis) + endRoom(line.toLabel, axis);
      const pill = label ? ends + (axis === "x" ? label.width : label.height) : 0;
      return Math.max(CARD_GAP, ...counts.map((count) => count + 2 * LABEL_MARGIN), pill + 2 * LABEL_MARGIN);
    };
    const before = gaps[from]!.get(to) ?? plain;
    const gap = { x: Math.max(before.x, needed("x")), y: Math.max(before.y, needed("y")) };
    gaps[from]!.set(to, gap);
    gaps[to]!.set(from, gap);
  }
  return gaps;
}
