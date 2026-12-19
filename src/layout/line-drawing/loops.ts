/**
 * Lines from a card to itself: each loops out of one side of its card and
 * back in, its two ends spread along that side, clear of other cards and of
 * other loops. A loop with no room on any side asks for room past its card.
 */
import type { Point } from "../../geometry";
import type { LayoutCard, LayoutLine, PlacedCard, Room } from "../model";
import { CARD_CLEARANCE, LABEL_MARGIN } from "../spacing";
import { tableRun } from "../tables";
import { laneOf, type Grid } from "./grid";
import { type LineEnds, type Port, type Side } from "./ends";

/** How far a loop runs out from its card, and how far apart its ends are, at least. */
const LOOP_OUT = 32;
const LOOP_SPAN = 32;

/**
 * How far a loop runs out from its card, and how far apart along the side
 * its ends are, on a side `level` (its top or bottom) or not: far enough for
 * its label to sit on the run along the side, clear of the card, of the
 * marks at its ends and of its ends' runs.
 */
function loopSize(line: LayoutLine, level: boolean): { out: number; span: number } {
  const { label } = line;
  if (!label) return { out: LOOP_OUT, span: LOOP_SPAN };
  const marks = [line.endMarks?.from, line.endMarks?.to].map((mark) => (mark ? mark.width / 2 + LABEL_MARGIN : 0));
  const [across, along] = level ? [label.height, label.width] : [label.width, label.height];
  return { out: Math.max(LOOP_OUT, across / 2 + 2 * LABEL_MARGIN), span: Math.max(LOOP_SPAN, along + 4 * LABEL_MARGIN + marks[0]! + marks[1]!) };
}

/**
 * The sides a loop is tried on, in order: going down, a side, as ELK puts
 * it, then the bottom; going right, the bottom, then the top.
 */
const LOOP_SIDES: Readonly<Record<"down" | "right", readonly Side[]>> = {
  down: ["right", "left", "bottom", "top"],
  right: ["bottom", "top", "right", "left"],
};

/**
 * The route of line `i`, from a card to itself: out of a side, along it and
 * back in, its `from` end before its `to` end along the side, as big as
 * `loopSize` says. It goes on the first side, and at the place nearest that
 * side's middle, where both its ends are free, no other end is between them
 * and its runs pass no other card and no other line; none when there's no
 * such place. It then takes the slots between its ends too, so no line
 * ends inside it and has to cross it. A table's link to itself loops
 * between its own two points instead (see `routeTableLoop`).
 */
export function routeLoop(grid: Grid, ends: LineEnds, line: LayoutLine, i: number, direction: "down" | "right"): Point[] | undefined {
  if (line.ports) return routeTableLoop(grid, ends, line, i);
  const card = line.from;
  for (const side of LOOP_SIDES[direction]) {
    const { out, span } = loopSize(line, side === "top" || side === "bottom");
    const slots = ends.slotsOf(card, side);
    const middle = ends.middleOf(card, side);
    const pairs = slots
      .flatMap((a) => {
        const b = slots.find((s) => s >= a + span);
        return b === undefined ? [] : [[a, b] as const];
      })
      .sort(([a1, b1], [a2, b2]) => Math.abs((a1 + b1) / 2 - middle) - Math.abs((a2 + b2) / 2 - middle) || a1 - a2);
    for (const [a, b] of pairs) {
      const from = ends.portAt(card, side, a);
      const to = ends.portAt(card, side, b);
      if (!from || !to || !ends.isFree(from, i, "from") || !ends.isFree(to, i, "to") || !ends.noneBetween(from, to)) continue;
      const loop = loopRoute(grid, from, to, out, laneOf(line.status));
      if (!loop) continue;
      ends.take(from, i, "from");
      ends.take(to, i, "to");
      ends.takeBetween(from, to, i);
      grid.markRoute(loop.onGrid, laneOf(line.status));
      return loop.route;
    }
  }
  return undefined;
}

/**
 * The route of line `i`, a table's link to itself, out of the side its two
 * points are on and back in, running along that side far enough out for
 * its label and past both its crow's feet: none when something's in the way.
 */
function routeTableLoop(grid: Grid, ends: LineEnds, line: LayoutLine, i: number): Point[] | undefined {
  const [from, to] = [ends.groupOf(i, "from")?.port, ends.groupOf(i, "to")?.port];
  if (!from || !to) return undefined;
  const out = Math.max(loopSize(line, false).out, tableRun(line, "from"), tableRun(line, "to"));
  const loop = loopRoute(grid, from, to, out, laneOf(line.status));
  if (!loop) return undefined;
  grid.markRoute(loop.onGrid, laneOf(line.status));
  return loop.route;
}

/**
 * The room to make for a loop with no place on any side of its `card`: a
 * band past the first side it's tried on, or past `only` when it can only
 * go there, as a table's link to itself, as wide as the loop runs out and
 * the clearance other cards keep, with a grid step to spare.
 */
export function loopRoom(card: PlacedCard<LayoutCard>, line: LayoutLine, direction: "down" | "right", only?: Side): Room {
  const side = only ?? LOOP_SIDES[direction][0]!;
  const level = side === "top" || side === "bottom";
  const size = loopSize(line, level).out + 2 * CARD_CLEARANCE;
  const axis = level ? "y" : "x";
  const [start, length] = level ? [card.y, card.card.height] : [card.x, card.card.width];
  // Past the right or bottom, what starts beyond the card moves on; before the left or top, the card itself and what's after it.
  return { axis, at: side === "right" || side === "bottom" ? start + length + 1 : start, size };
}

/**
 * A loop out of `from` and back into `to`, on one side of a card, running
 * along it on the first grid line at least `out` from the card, and the
 * part of it on the grid, past the card's own clearance: none when that part
 * crosses a blocked point or another line, or runs along a stretch kept for
 * lines in a lane other than `lane`.
 */
function loopRoute(grid: Grid, from: Port, to: Port, out: number, lane: number): { route: Point[]; onGrid: Point[] } | undefined {
  const level = from.side === "top" || from.side === "bottom";
  const sign = from.side === "top" || from.side === "left" ? -1 : 1;
  const edge = level ? from.edge.y : from.edge.x;
  const origin = level ? grid.y0 : grid.x0;
  const raw = (edge + sign * out - origin) / grid.step;
  const along = origin + (sign < 0 ? Math.floor(raw + 1e-9) : Math.ceil(raw - 1e-9)) * grid.step;
  const corner = (p: Point): Point => (level ? { x: p.x, y: along } : { x: along, y: p.y });
  const route = [from.edge, corner(from.edge), corner(to.edge), to.edge];
  // Every grid point on the runs, from the first clear of the card.
  const clear = [from.ray[0]!, to.ray[0]!].map((cell) => grid.pointOf(cell));
  const runs: [Point, Point][] = [
    [clear[0]!, route[1]!],
    [route[1]!, route[2]!],
    [route[2]!, clear[1]!],
  ];
  for (const [a, b] of runs) {
    const runsLevel = a.y === b.y;
    const length = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    for (let s = 0; s <= length; s += grid.step) {
      const t = length === 0 ? 0 : s / length;
      const cell = grid.cellAt({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      if (cell === undefined || grid.blocked[cell] || grid.level[cell] || grid.upright[cell] || !grid.inLane(cell, runsLevel, lane)) return undefined;
    }
  }
  return { route, onGrid: [clear[0]!, route[1]!, route[2]!, clear[1]!] };
}
