/**
 * The room the compact layout keeps between what it places, in px, shared
 * by packing and line drawing: packing leaves room between the cards for
 * what line drawing puts there.
 */
import type { EndLabelSize } from "./model";

/**
 * The least gap packing leaves between two cards, across the flow or along
 * it: room for a few lines side by side, each a little way from the cards.
 */
export const CARD_GAP = 56;

/**
 * How far each end of a line runs straight out of its card before it may
 * turn: past the biggest mark at a line's end, so a mark is never squeezed
 * onto a bend.
 */
export const END_RUN = 24;

/** How far lines keep from the cards they pass, and the boxes their badges and tags overhang. */
export const CARD_CLEARANCE = 8;

/** How far apart line ends on one side of a card are spread, at least, unless they share a mark. */
export const END_PITCH = 16;

/** How far a line's label keeps from the cards, and from the marks at lines' ends. */
export const LABEL_MARGIN = 4;

/**
 * How far apart lines' labels keep in a picture that asks for it, such as
 * a flowchart's: far enough to read as two, rather than stacked one
 * against the other, as a loop's two lines' labels would be.
 */
export const PILL_GAP = 16;

/**
 * Where a count sits beside a line's end, as ELK puts it: `card` px past
 * the count's own clearance from the card, and `line` px to one side of the
 * line.
 */
export const COUNT_OFFSET = { card: 2, line: 3 } as const;

/** How much further along its line than its first spot a count may go, to find a clear one. */
export const COUNT_SLIDE = 8;

/**
 * How far from its card a count reaches along its line, at the furthest it
 * may go, running along `axis`.
 */
export function countReach(count: EndLabelSize, axis: "x" | "y"): number {
  return COUNT_OFFSET.card + count.clear + COUNT_SLIDE + (axis === "y" ? count.height : count.width);
}

/**
 * How far from its card a line's end takes up, running along `axis`, before
 * a label in the line's middle may start: its straight run out of the card,
 * or as far as its count reaches when it has one.
 */
export function endRoom(count: EndLabelSize | undefined, axis: "x" | "y"): number {
  if (!count) return END_RUN;
  return Math.max(END_RUN, COUNT_OFFSET.card + count.clear + (axis === "y" ? count.height : count.width));
}
