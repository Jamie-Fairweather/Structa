/**
 * The gaps packing keeps between cards: the same between any two cards,
 * and wider between two joined by a line with labels, so that the labels
 * have room on the line between them.
 */
import type { LayoutLine } from "../model";
import { CARD_GAP, COUNT_OFFSET, countReach, endRoom, LABEL_MARGIN } from "../spacing";

/** The least gap between two cards side by side, `x`, and one above the other, `y`. */
export interface Gap {
  readonly x: number;
  readonly y: number;
}

export const PLAIN_GAP: Gap = { x: CARD_GAP, y: CARD_GAP };

/**
 * For each card, the cards it needs a wider gap from than CARD_GAP, by
 * index, with that gap, for a line straight across the gap to hold its
 * labels. A count sits nearer its own end than the line's other end. A
 * line's label sits on the line between its two cards, clear of their marks
 * and counts at both ends: one above the other, the gap must hold the
 * label's height and the room each end takes up along the line; side by
 * side, its width and that room. Two cards with several such lines get the
 * widest gap any of them needs.
 */
export function labelGaps(lines: readonly LayoutLine[], cardCount: number): Map<number, Gap>[] {
  const gaps = Array.from({ length: cardCount }, () => new Map<number, Gap>());
  for (const line of lines) {
    const { label, from, to } = line;
    if (from === to || (!label && !line.fromLabel && !line.toLabel)) continue;
    const needed = (axis: "x" | "y") => {
      const counts = [line.fromLabel, line.toLabel].map((count) => (count ? COUNT_OFFSET.card + count.clear + countReach(count, axis) : 0));
      const pill = label ? endRoom(line.fromLabel, axis) + (axis === "x" ? label.width : label.height) + endRoom(line.toLabel, axis) : 0;
      return Math.max(CARD_GAP, ...counts.map((count) => count + 2 * LABEL_MARGIN), pill + 2 * LABEL_MARGIN);
    };
    const before = gaps[from]!.get(to) ?? PLAIN_GAP;
    const gap = { x: Math.max(before.x, needed("x")), y: Math.max(before.y, needed("y")) };
    gaps[from]!.set(to, gap);
    gaps[to]!.set(from, gap);
  }
  return gaps;
}
