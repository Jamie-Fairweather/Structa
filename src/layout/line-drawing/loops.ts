/**
 * Lines from a card to itself: each loops out of one side of its card and
 * back in, its two ends spread along that side, clear of other cards and of
 * other loops. A loop with no room on any side asks for room past its card.
 * A table's links to itself nest, each outside the shorter ones on its side.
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
 * between its own two points instead: see `routeTableLoop`.
 *
 * When `packed`, it takes the place nearest the side's start instead, so
 * the loops on a side pack from one end, rather than one in the middle
 * leaving too little room either side of it for the next (see `drawLines`).
 */
export function routeLoop(grid: Grid, ends: LineEnds, line: LayoutLine, i: number, direction: "down" | "right", packed = false): Point[] | undefined {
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
      .sort(([a1, b1], [a2, b2]) => (packed ? 0 : Math.abs((a1 + b1) / 2 - middle) - Math.abs((a2 + b2) / 2 - middle)) || a1 - a2);
    for (const [a, b] of pairs) {
      const from = ends.portAt(card, side, a);
      const to = ends.portAt(card, side, b);
      if (!from || !to || !ends.isFree(from, i, "from") || !ends.isFree(to, i, "to") || !ends.noneBetween(from, to)) continue;
      const loop = loopRoute(grid, from, to, out, laneOf(line.status));
      if (typeof loop === "string") continue;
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
 * How many grid steps further out than it needs a table's link to itself
 * is tried, after the first, to run round a loop it would otherwise cross.
 */
const WIDER_TRIES = 6;

/** A table's link to itself, once routed: its table and side, the stretch down the side it spans, and how far out it runs and its label reaches. */
export interface TableLoop {
  readonly card: number;
  readonly side: Side;
  readonly top: number;
  readonly bottom: number;
  /** How far out from the side its run along it is. */
  readonly out: number;
  /** How far its label reaches past that run, either way: none without one. */
  readonly reach: number;
  /** How far up and down the side its label may reach, sitting anywhere on that run: none without one. */
  readonly labelled?: { readonly top: number; readonly bottom: number };
  /** Its runs out of its two points and back in, each with where down the side its point is and the grid points it runs through. */
  readonly runs: readonly { readonly at: number; readonly cells: readonly number[] }[];
}

/** What routing a table's link to itself came to: its route, or room to make past its table, or nothing, when room can't help. */
export type TableLoopRoute =
  | { readonly kind: "routed"; readonly route: Point[] }
  | { readonly kind: "room"; readonly room: Room }
  | { readonly kind: "failed"; readonly why: string };

/**
 * The route of line `i`, a table's link to itself, out of the side its two
 * points are on and back in, running along that side far enough out for
 * its label and past both its crow's feet. Loops on one side of one table
 * nest: drawn shortest first (see `drawLines`), each runs outside every
 * loop already there that it spans, its label clear of theirs, and when it
 * still meets one, a grid step further out, up to WIDER_TRIES times. When
 * it meets a card, or the edge of the grid, it asks for room past its
 * table; when it meets only loops, room can't help.
 *
 * With `fit`, as when the layout repairs a picture (see `layout()`), loops
 * are fitted round each other more carefully: a label with no room
 * between the crow's feet along its run, its own or other lines', runs past
 * every crow's foot near it (see `pastFeet`), and outside any other loop's
 * label level with it, so loops whose rows nest keep their labels apart
 * too; a loop may run along the runs of loops sharing one of its points;
 * and when every way meets a line, it may cross one after all.
 */
export function routeTableLoop(
  grid: Grid,
  ends: LineEnds,
  line: LayoutLine,
  i: number,
  cards: readonly PlacedCard<LayoutCard>[],
  routed: TableLoop[],
  lines: readonly LayoutLine[],
  fit = false,
): TableLoopRoute {
  const [from, to] = [ends.groupOf(i, "from")?.port, ends.groupOf(i, "to")?.port];
  if (!from || !to) return { kind: "failed", why: `no free end for ${line.path}` };
  const [top, bottom] = [Math.min(from.at, to.at), Math.max(from.at, to.at)];
  const reach = line.label ? line.label.width / 2 + LABEL_MARGIN : 0;
  const inside = routed.filter((loop) => loop.card === from.card && loop.side === from.side && loop.top < bottom && top < loop.bottom);
  const past = fit ? pastFeet(line, from, top, bottom, ends, lines) : 0;
  let least = Math.max(
    loopSize(line, false).out,
    tableRun(line, "from"),
    tableRun(line, "to"),
    past,
    ...inside.map((loop) => loop.out + Math.max(grid.step, loop.reach + reach + LABEL_MARGIN)),
  );
  const labelled = line.label ? { top: top - line.label.height / 2, bottom: bottom + line.label.height / 2 } : undefined;
  // A label past the crow's feet can't slide along its run: it runs outside any other loop's label it would meet.
  if (past > 0 && labelled) {
    const level = routed
      .filter((loop) => loop.card === from.card && loop.side === from.side && !inside.includes(loop) && loop.labelled)
      .filter((loop) => loop.labelled!.top < labelled.bottom + LABEL_MARGIN && labelled.top < loop.labelled!.bottom + LABEL_MARGIN)
      .sort((a, b) => a.out - b.out);
    for (const loop of level) {
      const apart = loop.reach + reach + LABEL_MARGIN;
      if (Math.abs(least - loop.out) < apart + grid.step) least = Math.max(least, loop.out + apart + grid.step);
    }
  }
  const lane = laneOf(line.status);
  // Loops that share a point run out of it together, as lines sharing one do, so this one may run along their runs out of it.
  const shared = new Set(
    routed
      .filter((loop) => fit && loop.card === from.card && loop.side === from.side)
      .flatMap(({ runs }) => runs.filter(({ at }) => at === from.at || at === to.at).flatMap(({ cells }) => cells)),
  );
  // When every way meets a line, such as a loop with one end between this one's ends, it may cross lines after all.
  for (const crossing of fit ? [false, true] : [false]) {
    for (let k = 0; k <= WIDER_TRIES; k++) {
      const out = least + k * grid.step;
      const loop = loopRoute(grid, from, to, out, lane, shared, crossing);
      if (loop === "met a line") continue;
      if (loop === "met a card") return { kind: "room", room: sideRoom(cards[from.card]!, from.side, out) };
      grid.markRoute(loop.onGrid, lane);
      const along = from.side === "left" ? from.edge.x - loop.route[1]!.x : loop.route[1]!.x - from.edge.x;
      const runs = [
        { at: from.at, cells: loop.runs[0]! },
        { at: to.at, cells: loop.runs[2]! },
      ];
      routed.push({ card: from.card, side: from.side, top, bottom, out: along, reach, runs, ...(labelled ? { labelled } : {}) });
      return { kind: "routed", route: loop.route };
    }
  }
  return { kind: "failed", why: `no way round the loops beside ${line.path}` };
}

/**
 * How far out a table's link to itself, `line`, must run along its side
 * for its label to sit on that run clear of the crow's feet there, when the
 * label can't sit anywhere on it between its ends, from `top` to `bottom`
 * down the side `from` is on, clear of the crow's feet there, its own two
 * and those of other lines ending between them: past the longest crow's
 * foot of any line ending on that side near enough to the loop for the
 * label to meet it. None without a label, or when it fits between them.
 */
function pastFeet(line: LayoutLine, from: Port, top: number, bottom: number, ends: LineEnds, lines: readonly LayoutLine[]): number {
  const { label } = line;
  if (!label) return 0;
  const reach = label.height / 2 + 2 * LABEL_MARGIN;
  // Every crow's foot on the side near enough to the loop for its label to meet it, its own two among them: where it reaches up and down the side, and how far out.
  const feet = ends.tablePoints
    .filter((point) => point.card === from.card && point.side === from.side)
    .flatMap(({ y, members }) =>
      members.flatMap(({ line: j, end }) => {
        const mark = lines[j]!.endMarks?.[end];
        return mark && y + mark.width / 2 >= top - reach && y - mark.width / 2 <= bottom + reach ? [{ top: y - mark.width / 2, bottom: y + mark.width / 2, length: mark.length }] : [];
      }),
    );
  // The label fits between the feet when its middle can sit on the run, somewhere from `top` to `bottom`, twice LABEL_MARGIN clear of each.
  const half = label.height / 2 + 2 * LABEL_MARGIN;
  const clearAt = (y: number) => feet.every((foot) => y + half <= foot.top || y - half >= foot.bottom);
  const tries = [top, bottom, ...feet.flatMap((foot) => [foot.top - half, foot.bottom + half])].filter((y) => y >= top && y <= bottom);
  if (tries.some(clearAt)) return 0;
  return Math.max(0, ...feet.map((foot) => foot.length)) + LABEL_MARGIN + label.width / 2 + 1;
}

/**
 * How much further than usual the routing grid reaches past the cards, so
 * that a table's links to itself can run outside one another on one side,
 * labels and all, even at the edge of the picture: none unless some table
 * has more than one. A multiple of 64 px (see `Grid`).
 */
export function loopsMargin(lines: readonly LayoutLine[]): number {
  const byCard = new Map<number, number[]>();
  for (const line of lines) {
    if (!line.ports || line.from !== line.to) continue;
    const width = Math.max(loopSize(line, false).out, tableRun(line, "from"), tableRun(line, "to")) + (line.label ? line.label.width + 2 * LABEL_MARGIN : 0);
    byCard.set(line.from, [...(byCard.get(line.from) ?? []), width]);
  }
  const widest = Math.max(0, ...[...byCard.values()].filter((widths) => widths.length > 1).map((widths) => widths.reduce((sum, w) => sum + w, 0)));
  return Math.ceil(widest / 64) * 64;
}

/**
 * The room to make for a loop with no place on any side of its `card`: a
 * band past the first side it's tried on, as wide as the loop runs out and
 * the clearance other cards keep, with a grid step to spare.
 */
export function loopRoom(card: PlacedCard<LayoutCard>, line: LayoutLine, direction: "down" | "right"): Room {
  const side = LOOP_SIDES[direction][0]!;
  return sideRoom(card, side, loopSize(line, side === "top" || side === "bottom").out);
}

/** A band past `side` of `card`, room for a loop that runs `out` from it, and the clearance other cards keep, with a grid step to spare. */
function sideRoom(card: PlacedCard<LayoutCard>, side: Side, out: number): Room {
  const level = side === "top" || side === "bottom";
  const size = out + 2 * CARD_CLEARANCE;
  const axis = level ? "y" : "x";
  const [start, length] = level ? [card.y, card.card.height] : [card.x, card.card.width];
  // Past the right or bottom, what starts beyond the card moves on; before the left or top, the card itself and what's after it.
  return { axis, at: side === "right" || side === "bottom" ? start + length + 1 : start, size };
}

/**
 * A loop out of `from` and back into `to`, on one side of a card, running
 * along it on the first grid line at least `out` from the card, and the
 * part of it on the grid, past the card's own clearance; or what that part
 * meets: a card or the grid's edge, or another line, but on the grid
 * points `shared`, or a stretch kept for lines in a lane other than
 * `lane`. With `crossing`, it meets a line only running along it, not
 * across it. With it, the grid points each of its three runs goes through.
 */
function loopRoute(
  grid: Grid,
  from: Port,
  to: Port,
  out: number,
  lane: number,
  shared: ReadonlySet<number> = new Set(),
  crossing = false,
): { route: Point[]; onGrid: Point[]; runs: number[][] } | "met a card" | "met a line" {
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
  const cells = runs.map((): number[] => []);
  for (const [k, [a, b]] of runs.entries()) {
    const runsLevel = a.y === b.y;
    const length = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    for (let s = 0; s <= length; s += grid.step) {
      const t = length === 0 ? 0 : s / length;
      const cell = grid.cellAt({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      if (cell === undefined || grid.blocked[cell]) return "met a card";
      const met = crossing ? (runsLevel ? grid.level[cell] : grid.upright[cell]) : grid.level[cell] || grid.upright[cell];
      if ((!shared.has(cell) && met) || !grid.inLane(cell, runsLevel, lane)) return "met a line";
      cells[k]!.push(cell);
    }
  }
  return { route, onGrid: [clear[0]!, route[1]!, route[2]!, clear[1]!], runs: cells };
}
