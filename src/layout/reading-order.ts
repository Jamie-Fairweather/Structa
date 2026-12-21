/**
 * The reading order the compact layout keeps from ELK's arrangement: which
 * card of each line comes first along the flow, for the lines that have to
 * keep it.
 */
import type { Box } from "../geometry";
import type { BoxStep, Direction } from "../input";
import { boxOf } from "./geometry";
import { flowAxis, LEEWAY, orderedLines, stepLevel, turnedRound, type BoxPlan } from "./hints";
import type { LayoutCard, LayoutLine, PlacedCard, Scene } from "./model";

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
  /**
   * The gap to keep between the two cards along the flow, in place of the
   * gap packing keeps between them: for a step that keeps them further
   * apart than a line would (see `ReadingOrder.steps`). None for a line.
   */
  readonly gap?: number;
  /**
   * For blocks of cards next to each other: the line keeps its order
   * wherever the blocks are placed. A card placed at an edge shares it
   * with the cards next to it, so a placement hint turns round only the
   * lines into the cards level with it in its block, at the edge the flow
   * starts at, or out of them, at the edge it ends at; and the blocks leave
   * those out themselves (see `notes.ts`), rather than every line into or
   * out of the block. None for cards, and blocks a card's notes make.
   */
  readonly byCards?: true;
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
   * though no line joins them, so that the box stretches as far as
   * placement hints need it to (see `hintsInBoxes`): packing keeps each as
   * it keeps a line's cards in order, as far apart as the cards and gaps
   * outside the box that the step stands for. None when there are none.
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
 * that the hints need it to run back round, as `plan` says (see
 * `hintsInBoxes`). With area boxes, the hints may need steps inside the
 * boxes too, which `plan` gives. With `backBeside`,
 * the lines that run back against the flow are marked to meet their cards
 * on the sides across it when they can.
 */
export function readingOrder(scene: Scene<LayoutCard, LayoutLine, unknown>, direction: Direction, plan: BoxPlan, backBeside = false): ReadingOrder {
  const { cards } = scene;
  const [layoutCards, layoutLines] = [cards.map(({ card }) => card), scene.lines.map(({ line }) => line)];
  const atEdges = turnedRound(layoutCards, layoutLines, direction);
  const turned = atEdges.map((turn, i) => turn || plan.turned[i]!);
  const steps = plan.steps.length > 0 ? { steps: stepsApart(plan.steps, layoutCards, layoutLines, direction) } : {};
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

/** By each line's index, whether a picture runs it with the flow: one that keeps an order along the flow, its first card wholly before its other. */
export function ranWithFlow(scene: Scene<LayoutCard, LayoutLine, unknown>, direction: Direction): boolean[] {
  const { cards } = scene;
  return orderedLines(
    cards.map(({ card }) => card),
    scene.lines.map(({ line }) => line),
  ).map((o) => o !== undefined && alongFlow(boxOf(cards[o.first]!), direction).end <= alongFlow(boxOf(cards[o.then]!), direction).start);
}

/**
 * The steps `steps` inside area boxes as packing keeps them: each its first
 * card before its other, their starts as far apart as the step's length,
 * the cards and gaps outside the box it stands for (see `hintsInBoxes`).
 * Should those go round further along, the step's length is unknown: then
 * each level it rises is as long as the shortest card along the flow and
 * the plain gap, so the box stretches at least that far.
 */
function stepsApart(steps: readonly BoxStep[], cards: readonly LayoutCard[], lines: readonly LayoutLine[], direction: Direction): Ordered[] {
  const axis = flowAxis(direction);
  const size = (c: number) => (axis === "y" ? cards[c]!.height : cards[c]!.width);
  const level = stepLevel(cards, lines, direction);
  return steps.map(({ first, then, rise, length = rise * level }) => ({ first, then, gap: length - size(first) }));
}

/**
 * The lines the reading order keeps, `order.kept`, that close no loop of
 * lines along the flow, each as its two cards in order: whatever else
 * moves, these keep their order. One line of every loop runs back against
 * the flow, and which one is up to the layout, so lines round a loop are
 * left out, even where ELK ran them with the flow.
 */
export function steadyLines(cards: readonly LayoutCard[], lines: readonly LayoutLine[], order: ReadingOrder): Ordered[] {
  const looping = roundLoops(cards, lines);
  return order.kept.filter((o, i): o is Ordered => o !== undefined && !looping[i]);
}

/**
 * The reading order `order`, but with every line round a loop of lines
 * along the flow free to go either way, as `steadyLines` leaves them out:
 * which line of a loop runs back is then up to packing, not ELK. Which
 * lines would rather meet their cards on their sides, `order.back`, stays
 * as ELK ran them until the cards are placed (see `backAsPlaced`).
 */
export function loopsFree(cards: readonly LayoutCard[], lines: readonly LayoutLine[], order: ReadingOrder): ReadingOrder {
  const looping = roundLoops(cards, lines);
  return { ...order, kept: order.kept.map((o, i) => (looping[i] ? undefined : o)) };
}

/**
 * `order`, for `lines` round cards placed at `placed`, with which of the
 * lines round a loop of lines along the flow run back read from where the
 * cards are: with the loops free (see `loopsFree`), packing may run
 * another line of a loop back than ELK did, and that line, not ELK's,
 * then meets its cards on their sides.
 */
export function backAsPlaced(order: ReadingOrder, placed: readonly PlacedCard<LayoutCard>[], lines: readonly LayoutLine[]): ReadingOrder {
  if (!order.back) return order;
  const cards = placed.map(({ card }) => card);
  const looping = roundLoops(cards, lines);
  const ordered = orderedLines(cards, lines);
  const along = (c: number) => alongFlow(boxOf(placed[c]!), order.direction);
  const back = order.back.map((runsBack, i) => {
    const o = ordered[i];
    return looping[i] && o !== undefined ? along(o.first).end > along(o.then).start + LEEWAY : runsBack;
  });
  return { ...order, back };
}

/** By each line's index, whether it's round a loop of lines along the flow: whether its other card leads back to its first along them. */
export function roundLoops(cards: readonly LayoutCard[], lines: readonly LayoutLine[]): boolean[] {
  const ordered = orderedLines(cards, lines);
  const next = cards.map(() => [] as number[]);
  for (const o of ordered) if (o) next[o.first]!.push(o.then);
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
  return ordered.map((o) => o !== undefined && reaches(o.then, o.first));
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
