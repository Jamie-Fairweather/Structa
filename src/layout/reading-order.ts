/**
 * The reading order the compact layout keeps from ELK's arrangement: which
 * card of each line comes first along the flow, for the lines that have to
 * keep it.
 */
import type { Box } from "../geometry";
import type { Direction } from "../input";
import { boxOf } from "./geometry";
import { hintsInBoxes, LEEWAY, orderedLines, turnedRound } from "./hints";
import type { LayoutArea, LayoutCard, LayoutLine, Scene } from "./model";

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
  /**
   * Two cards in an area's box kept one before the other along the flow,
   * though no line joins them, so that the box reaches where placement
   * hints need it (see `hintsInBoxes`): packing keeps each as it keeps a
   * line's cards in order. None when there are none.
   */
  readonly steps?: readonly Ordered[];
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
 * the flow starts or ends at, or with area boxes, a loop of boxes and cards
 * that the hints need it to run back round (see `hints.ts`). With area
 * boxes, the hints may need steps inside the boxes too. With `backBeside`,
 * the lines that run back against the flow are marked to meet their cards
 * on the sides across it when they can.
 */
export function readingOrder(scene: Scene<LayoutCard, LayoutLine, Pick<LayoutArea, "id" | "parent">>, direction: Direction, backBeside = false): ReadingOrder {
  const { cards } = scene;
  const [layoutCards, layoutLines] = [cards.map(({ card }) => card), scene.lines.map(({ line }) => line)];
  const atEdges = turnedRound(layoutCards, layoutLines, direction);
  const inBoxes = hintsInBoxes(
    layoutCards,
    layoutLines,
    scene.areas.map(({ area }) => area),
    direction,
  );
  const turned = atEdges.map((turn, i) => turn || inBoxes.turned[i]!);
  const steps = inBoxes.steps.length > 0 ? { steps: inBoxes.steps } : {};
  // A note's connector is an aside: it says nothing about where its cards go.
  const loose = (line: LayoutLine) => line.free || line.from === line.to || cards[line.from]!.card.note || cards[line.to]!.card.note;
  const kept = scene.lines.map(({ line }, i): Ordered | undefined => {
    if (loose(line) || turned[i]) return undefined;
    const [first, then] = line.toFirst ? [line.to, line.from] : [line.from, line.to];
    const [a, b] = [alongFlow(boxOf(cards[first]!), direction), alongFlow(boxOf(cards[then]!), direction)];
    return a.end <= b.start ? { first, then } : undefined;
  });
  if (!backBeside) return { direction, kept, ...steps };
  return { direction, kept, ...steps, back: scene.lines.map(({ line }, i) => !loose(line) && !kept[i]) };
}

/**
 * The lines the reading order keeps, `order.kept`, that close no loop of
 * lines along the flow, each as its two cards in order: whatever else
 * moves, these keep their order. One line of every loop runs back against
 * the flow, and which one is up to the layout, so lines round a loop are
 * left out, even where ELK ran them with the flow.
 */
export function steadyLines(cards: readonly LayoutCard[], lines: readonly LayoutLine[], order: ReadingOrder): Ordered[] {
  const next = cards.map(() => [] as number[]);
  for (const o of orderedLines(cards, lines)) if (o) next[o.first]!.push(o.then);
  const reaches = (from: number, to: number) => {
    const seen = new Set([from]);
    const stack = [from];
    for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
      if (at === to) return true;
      for (const n of next[at]!) {
        if (seen.has(n)) continue;
        seen.add(n);
        stack.push(n);
      }
    }
    return false;
  };
  return order.kept.filter((o) => o !== undefined).filter(({ first, then }) => !reaches(then, first));
}

/** Whether each of `lines` has its first card end before its other card starts along the flow, in `scene`. */
export function inOrder(scene: Pick<Scene<LayoutCard, unknown, unknown>, "cards">, lines: readonly Ordered[], direction: Direction): boolean {
  const { cards } = scene;
  return lines.every(({ first, then }) => alongFlow(boxOf(cards[first]!), direction).end <= alongFlow(boxOf(cards[then]!), direction).start + LEEWAY);
}

/** Where a box starts and ends along the flow: top to bottom going down, left to right going right. */
export function alongFlow(box: Box, direction: Direction): { start: number; end: number } {
  return direction === "down" ? { start: box.y, end: box.y + box.height } : { start: box.x, end: box.x + box.width };
}
