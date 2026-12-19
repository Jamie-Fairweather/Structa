/**
 * Lines drawn as one straight run across the gap between two cards' facing
 * sides, without a search:
 *
 * - a note's connector, from the note to the card it's about, beside it
 *   (see `../notes.ts`);
 * - a line along the flow between two cards closer than packing puts them,
 *   as ELK's own arrangement can: too close for both its ends to run as far
 *   straight out of their cards as they would, so a search would go round.
 *
 * The run meets each card where a line would best meet that side, near its
 * middle and at a diamond's corner, and keeps other line ends off that
 * place, as a line's end does.
 */
import type { Box, Point } from "../../geometry";
import { boxOf } from "../geometry";
import type { LayoutCard, LayoutLine, PlacedCard } from "../model";
import type { ReadingOrder } from "../reading-order";
import { CARD_CLEARANCE, CARD_GAP, END_RUN } from "../spacing";
import type { LineEnds, Port, Side } from "./ends";
import { laneOf, type Grid } from "./grid";

/** The sides of a line's two cards that face each other: the side at its `from` end, and at its `to` end. */
interface Facing {
  readonly from: Side;
  readonly to: Side;
}

/**
 * The connector `line`, line `i`, from a note to the card it's about, run
 * straight between their facing sides: none when the two don't face each
 * other or it can't be (see `straightAcross`).
 */
export function routeConnector(grid: Grid, ends: LineEnds, cards: readonly PlacedCard<LayoutCard>[], line: LayoutLine, i: number): Point[] | undefined {
  const facing = facingSides(boxOf(cards[line.from]!), boxOf(cards[line.to]!));
  return facing && straightAcross(grid, ends, cards, line, i, facing);
}

/**
 * Line `i`, `line`, run straight across a short gap between its two
 * cards, when it holds the reading order and its cards face each other
 * along the flow less than CARD_GAP apart, but at least END_RUN, room for
 * the arrow at its end. Only a line with no labels: a label needs room on
 * its line, and packing gives it that room. None otherwise, or when it
 * can't be (see `straightAcross`).
 */
export function routeShortGap(
  grid: Grid,
  ends: LineEnds,
  cards: readonly PlacedCard<LayoutCard>[],
  line: LayoutLine,
  i: number,
  order: ReadingOrder,
): Point[] | undefined {
  const kept = order.kept[i];
  // A line between tables ends at its own points only (see `columns.ts`).
  if (!kept || line.label || line.fromLabel || line.toLabel || line.shareKeys || line.ports) return undefined;
  const [first, then] = [boxOf(cards[kept.first]!), boxOf(cards[kept.then]!)];
  const down = order.direction === "down";
  const gap = down ? then.y - (first.y + first.height) : then.x - (first.x + first.width);
  if (gap >= CARD_GAP || gap < END_RUN) return undefined;
  const [before, after]: [Side, Side] = down ? ["bottom", "top"] : ["right", "left"];
  const facing = kept.first === line.from ? { from: before, to: after } : { from: after, to: before };
  return straightAcross(grid, ends, cards, line, i, facing);
}

/**
 * Line `i`, `line`, run straight between the `facing` sides of its two
 * cards, at the slot free on both that costs least, both ends' costs
 * together: none when no slot is free on both, or another card is in the
 * way. Its ends are taken, and the line is counted on the grid, so other
 * lines keep off it.
 */
function straightAcross(
  grid: Grid,
  ends: LineEnds,
  cards: readonly PlacedCard<LayoutCard>[],
  line: LayoutLine,
  i: number,
  facing: Facing,
): Point[] | undefined {
  const boxes = { from: boxOf(cards[line.from]!), to: boxOf(cards[line.to]!) };
  const level = facing.to === "left" || facing.to === "right";
  const shared = new Set(ends.slotsOf(line.from, facing.from));
  const port = (end: "from" | "to", at: number): Port => {
    const [box, side] = [boxes[end], facing[end]];
    const edge = level ? { x: side === "left" ? box.x : box.x + box.width, y: at } : { x: at, y: side === "top" ? box.y : box.y + box.height };
    return { card: line[end], side, at, edge, seed: -1, ray: [], beyond: [] };
  };
  const others = cards.map(boxOf).filter((_, k) => k !== line.from && k !== line.to);
  const choices = ends
    .slotsOf(line.to, facing.to)
    .filter((at) => shared.has(at))
    .map((at) => ({ at, cost: ends.slotCost(line.to, facing.to, at) + ends.slotCost(line.from, facing.from, at) }))
    .sort((a, b) => a.cost - b.cost || a.at - b.at);
  for (const { at } of choices) {
    const [from, to] = [port("from", at), port("to", at)];
    if (!ends.isFree(from, i, "from") || !ends.isFree(to, i, "to")) continue;
    if (others.some((box) => crosses(from.edge, to.edge, box))) continue;
    ends.take(from, i, "from");
    ends.take(to, i, "to");
    grid.markRoute(onGrid(grid, from.edge, to.edge, level), laneOf(line.status));
    return [from.edge, to.edge];
  }
  return undefined;
}

/**
 * The sides two cards, at a line's `from` end and its `to` end, face each
 * other on, when they overlap across the gap between them: none when they
 * don't.
 */
function facingSides(from: Box, to: Box): Facing | undefined {
  const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) > Math.max(a0, b0);
  if (overlap(from.y, from.y + from.height, to.y, to.y + to.height)) {
    if (from.x + from.width <= to.x) return { from: "right", to: "left" };
    if (to.x + to.width <= from.x) return { from: "left", to: "right" };
  }
  if (overlap(from.x, from.x + from.width, to.x, to.x + to.width)) {
    if (from.y + from.height <= to.y) return { from: "bottom", to: "top" };
    if (to.y + to.height <= from.y) return { from: "top", to: "bottom" };
  }
  return undefined;
}

/** Whether the straight run from `a` to `b` comes within CARD_CLEARANCE of a box. */
function crosses(a: Point, b: Point, box: Box): boolean {
  const [x0, x1, y0, y1] = [Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y)];
  return x1 > box.x - CARD_CLEARANCE && x0 < box.x + box.width + CARD_CLEARANCE && y1 > box.y - CARD_CLEARANCE && y0 < box.y + box.height + CARD_CLEARANCE;
}

/** The part of a straight run from `a` to `b` along a grid line that's on grid points: none when it has none. */
function onGrid(grid: Grid, a: Point, b: Point, level: boolean): Point[] {
  const [lo, hi] = level ? [Math.min(a.x, b.x), Math.max(a.x, b.x)] : [Math.min(a.y, b.y), Math.max(a.y, b.y)];
  const origin = level ? grid.x0 : grid.y0;
  const first = origin + Math.ceil((lo - origin) / grid.step - 1e-9) * grid.step;
  const last = origin + Math.floor((hi - origin) / grid.step + 1e-9) * grid.step;
  if (first > last) return [];
  return level ? [{ x: first, y: a.y }, { x: last, y: a.y }] : [{ x: a.x, y: first }, { x: a.x, y: last }];
}
