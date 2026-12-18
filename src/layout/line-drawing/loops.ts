/**
 * Lines from a card to itself: each loops out of one side of its card and
 * back in, its two ends spread along that side, clear of other cards and of
 * other loops.
 */
import type { Point } from "../../geometry";
import type { LayoutLine } from "../model";
import { LABEL_MARGIN } from "../spacing";
import type { Grid } from "./grid";
import { type LineEnds, type Port, type Side } from "./ends";

/** How far a loop runs out from its card, and how far apart its ends are, at least. */
const LOOP_OUT = 32;
const LOOP_SPAN = 32;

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
 * back in, its `from` end before its `to` end along the side. A loop with a
 * label runs out and along far enough for its label to sit on its middle run
 * clear of the card and of its ends. It goes on the first side, and at the
 * place nearest that side's middle, where both its ends are free and its
 * runs pass no other card; none when there's no such place.
 */
export function routeLoop(grid: Grid, ends: LineEnds, line: LayoutLine, i: number, direction: "down" | "right"): Point[] | undefined {
  const card = line.from;
  for (const side of LOOP_SIDES[direction]) {
    const level = side === "top" || side === "bottom";
    // The label sits on the run along the side: as far from the card as half its size across that run, and between the ends.
    const label = line.label;
    const out = Math.max(LOOP_OUT, label ? (level ? label.height : label.width) / 2 + 2 * LABEL_MARGIN : 0);
    const span = Math.max(LOOP_SPAN, label ? (level ? label.width : label.height) + 4 * LABEL_MARGIN : 0);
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
      if (!from || !to || !ends.isFree(from, i, "from") || !ends.isFree(to, i, "to")) continue;
      const loop = loopRoute(grid, from, to, out);
      if (!loop) continue;
      ends.take(from, i, "from");
      ends.take(to, i, "to");
      grid.markRoute(loop.onGrid);
      return loop.route;
    }
  }
  return undefined;
}

/**
 * A loop out of `from` and back into `to`, on one side of a card, running
 * along it on the first grid line at least `out` from the card, and the
 * part of it on the grid, past the card's own clearance: none when that part
 * crosses a blocked point or another line.
 */
function loopRoute(grid: Grid, from: Port, to: Port, out: number): { route: Point[]; onGrid: Point[] } | undefined {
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
    const length = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    for (let s = 0; s <= length; s += grid.step) {
      const t = length === 0 ? 0 : s / length;
      const cell = grid.cellAt({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      if (cell === undefined || grid.blocked[cell] || grid.level[cell] || grid.upright[cell]) return undefined;
    }
  }
  return { route, onGrid: [clear[0]!, route[1]!, route[2]!, clear[1]!] };
}
