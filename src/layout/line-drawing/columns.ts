/**
 * Where lines between tables meet them, in an ER diagram. Each end of such
 * a line attaches at a fixed span of its table's left or right side (its
 * `ports`): the middle of the row of the column it names, or its table's
 * header. Which side follows the side rule (see `tables.ts`), from where
 * packing put the tables. A table's link to itself loops out of its right
 * side, or its left when fewer other lines end there between or level with
 * its two ends, and never on a side where another of its loops would cross
 * it, unless both have one (see `loopSides`).
 *
 * The ends on one side of one span are spread about its middle as ELK
 * spreads them (see `elk-stage/ports.ts`), in the order their lines head
 * off, so they don't cross as they leave. The ends at a column's row all
 * meet it at its middle, at one point, and run in as one tree (see
 * `trees.ts`); but lines of different statuses never share a stretch, so
 * each status there gets a point of its own, a little apart within the row.
 * Of the lines leaving one side all heading down, the higher ones run
 * further out before they turn, so they turn outside the lower ones and
 * don't cross them; and the same for lines heading up. A loop heads up or
 * down the side, toward its other end, so its ends sit outside the ends of
 * lines heading off less steeply; and of loops sharing a row, the longer
 * one's end sits further from its other end, so it runs round the others.
 *
 * Lines run on the grid, so each point is routed on the grid line nearest
 * it, and once routed, each end's first run moves from that grid line to
 * its point (`onTheirRows`): a few px, so the line meets its table at the
 * row it names.
 */
import type { Point } from "../../geometry";
import { boxOf } from "../geometry";
import type { LayoutLine, PlacedCard, PortSpan } from "../model";
import { sidesBetween } from "../tables";
import type { End } from "./ends";
import type { Grid } from "./grid";

/**
 * How much of a column's row the points of different statuses there spread
 * over, at most, and how close they come, at least: a grid step, so each is
 * routed on a grid line of its own.
 */
const STATUS_SPREAD = 24;
const STATUS_PITCH = 8;

/** How far apart two points may be for a line between them to run straight across: less than a grid step. */
const STRAIGHT = 8;

/** One point where ends of lines meet a table's side: exactly where, and on which grid line they're routed. */
export interface TablePoint {
  readonly card: number;
  readonly side: "left" | "right";
  /** Where down the picture the point is. */
  readonly y: number;
  /** The grid line the ends there are routed on, the nearest free one. */
  readonly gridY: number;
  /** The ends that meet the table there, by line and end. */
  readonly members: readonly { readonly line: number; readonly end: End }[];
  /** How much further than its crow's feet need its lines run straight out before they may turn, so as not to cross (see `staggered`). */
  readonly stagger: number;
}

/** Which way a point's lines head as they leave it: up, down, or across (or some each way). */
type Heads = -1 | 0 | 1;

/** An end of a line between tables, with what's known of it while its points are found. */
interface TableEnd {
  readonly line: number;
  readonly end: End;
  readonly card: number;
  readonly span: PortSpan;
  side: "left" | "right";
}

/**
 * The points where every line with ports meets its tables, placed as
 * `cards` are, routed on `grid`: one for each end, or one shared by ends
 * at one column's row of one status. None for a diagram without such lines.
 */
export function tablePoints(
  cards: readonly PlacedCard<{ readonly width: number; readonly height: number }>[],
  lines: readonly LayoutLine[],
  grid: Grid,
  fit = false,
): TablePoint[] {
  const ends = lines.flatMap((line, i): TableEnd[] => {
    if (!line.ports) return [];
    const sides = line.from === line.to ? { from: "right" as const, to: "right" as const } : sidesBetween(boxOf(cards[line.from]!), boxOf(cards[line.to]!));
    return [
      { line: i, end: "from", card: line.from, span: line.ports.from, side: sides.from },
      { line: i, end: "to", card: line.to, span: line.ports.to, side: sides.to },
    ];
  });
  loopSides(ends, lines);

  // The ends on one side of one span, spread about its middle in the order their lines head off.
  const spans = new Map<string, TableEnd[]>();
  for (const end of ends) {
    const key = `${end.card} ${end.side} ${end.span.top} ${end.span.bottom}`;
    spans.set(key, [...(spans.get(key) ?? []), end]);
  }
  const points: Unplaced[] = [];
  for (const group of spans.values()) {
    const { card, side, span } = group[0]!;
    // Of ends heading off alike, such as loops along the side, the one going further sits further from
    // where it's going, so it runs round the others rather than across them. Of loops going as far, the
    // one drawn later runs outside (see `drawLines`), so, when loops are fitted (see `routeTableLoop`), it sits
    // further from where it's going too.
    const isLoop = (end: TableEnd) => lines[end.line]!.from === lines[end.line]!.to;
    const outside = (a: { end: TableEnd; heading: number }, b: { end: TableEnd }) => (fit && a.heading > 0 && isLoop(a.end) && isLoop(b.end) ? b.end.line - a.end.line : 0);
    const headed = group
      .map((end) => ({ end, heading: heading(end, ends, cards, lines), rise: otherY(end, ends, cards) - cards[card]!.y - middleOf(span) }))
      .sort((a, b) => a.heading - b.heading || b.rise - a.rise || outside(a, b) || a.end.line - b.end.line || (a.end.end === "from" ? -1 : 1));
    // At a column's row, the ends of each status share one point, but a loop's ends keep their own.
    const shares = span.top === span.bottom;
    const members: TableEnd[][] = [];
    const byStatus = new Map<string, TableEnd[]>();
    for (const { end } of headed) {
      const own = lines[end.line]!;
      if (!shares || own.from === own.to) {
        members.push([end]);
        continue;
      }
      const status = own.status ?? "unchanged";
      const there = byStatus.get(status);
      if (there) there.push(end);
      else {
        const list = [end];
        byStatus.set(status, list);
        members.push(list);
      }
    }
    const step = shares ? Math.max(STATUS_PITCH, STATUS_SPREAD / members.length) : members.length > 1 ? Math.min(span.gap, (span.bottom - span.top) / (members.length - 1)) : 0;
    const middle = cards[card]!.y + (span.top + span.bottom) / 2;
    members.forEach((list, k) => {
      const y = middle + (k - (members.length - 1) / 2) * step;
      const ways = new Set(
        list.map((end) => {
          const rise = otherY(end, ends, cards) - y;
          return Math.abs(rise) < STRAIGHT ? 0 : Math.sign(rise);
        }),
      );
      const heads = ways.size === 1 ? ([...ways][0] as Heads) : 0;
      points.push({ card, side, y, heads, members: list.map(({ line, end }) => ({ line, end })) });
    });
  }
  return staggered(onGridLines(points, grid), grid.step);
}

/** A point before it has its grid line and its stagger, with which way its lines head. */
type Unplaced = Omit<TablePoint, "gridY" | "stagger"> & { readonly heads: Heads };

/** A point on its grid line, before it has its stagger. */
type OnGrid = Unplaced & { readonly gridY: number };

/** Where down the picture the other end of an end's line is, at the middle of its span. */
function otherY(end: TableEnd, ends: readonly TableEnd[], cards: readonly PlacedCard<unknown>[]): number {
  const other = ends.find((e) => e.line === end.line && e.end !== end.end)!;
  return cards[other.card]!.y + middleOf(other.span);
}

/**
 * The points, each given its stagger. Of the points on one side of one
 * table whose lines all head down, each one higher runs a grid step further
 * out than the one below it before turning down, so its line turns outside
 * theirs and doesn't cross them; and the same, the other way up, for lines
 * heading up.
 */
function staggered(points: readonly OnGrid[], step: number): TablePoint[] {
  return points.map(({ heads, ...point }) => {
    const beyond = points.filter(
      (other) => other.card === point.card && other.side === point.side && other.heads === heads && heads !== 0 && (other.y - point.y) * heads > 0,
    );
    return { ...point, stagger: beyond.length * step };
  });
}

/**
 * Gives each table's links to itself, among `ends`, the side they loop out
 * of, shortest loop first: its right, unless more of its table's other
 * lines, and of its loops given a side already, end between the loop's two
 * ends there, or level with either, than on its left. Above all, a loop
 * keeps off a side where a loop already there crosses it, one of its ends
 * between the loop's ends and the other outside them; loops that only
 * nest, one inside the other, may share a side.
 */
function loopSides(ends: readonly TableEnd[], lines: readonly LayoutLine[]): void {
  const isLoop = (line: number) => lines[line]!.from === lines[line]!.to;
  const loops = ends
    .filter(({ line, end }) => end === "from" && isLoop(line))
    .map((from) => {
      const to = ends.find(({ line, end }) => line === from.line && end === "to")!;
      const [a, b] = [middleOf(from.span), middleOf(to.span)];
      return { from, to, lo: Math.min(a, b), hi: Math.max(a, b) };
    })
    .sort((a, b) => a.hi - a.lo - (b.hi - b.lo) || a.from.line - b.from.line);
  const sided = new Set<number>();
  for (const loop of loops) {
    const { from, lo, hi } = loop;
    const crosses = (side: "left" | "right") =>
      loops.some(
        (other) => sided.has(other.from.line) && other.from.card === from.card && other.from.side === side && ((other.lo < lo && lo < other.hi && other.hi < hi) || (lo < other.lo && other.lo < hi && hi < other.hi)),
      );
    const between = (side: "left" | "right") =>
      ends.filter(
        (end) =>
          end.card === from.card && end.line !== from.line && (!isLoop(end.line) || sided.has(end.line)) && end.side === side && middleOf(end.span) >= lo && middleOf(end.span) <= hi,
      ).length;
    const cost = (side: "left" | "right") => (crosses(side) ? ends.length : 0) + between(side);
    const side = cost("right") <= cost("left") ? "right" : "left";
    loop.from.side = side;
    loop.to.side = side;
    sided.add(from.line);
  }
}

function middleOf(span: PortSpan): number {
  return (span.top + span.bottom) / 2;
}

/**
 * Which way a line heads as it leaves its table's side: the angle from this
 * end toward its other end, measured outwards from the side, from straight
 * up (-π/2) to straight down (π/2), and on round for a line that doubles
 * back. A table's link to itself heads straight up or down its side,
 * toward its other end, or straight out when both its ends are at one row.
 */
function heading(end: TableEnd, ends: readonly TableEnd[], cards: readonly PlacedCard<{ readonly width: number }>[], lines: readonly LayoutLine[]): number {
  const line = lines[end.line]!;
  const other = ends.find((e) => e.line === end.line && e.end !== end.end)!;
  if (line.from === line.to) return (Math.sign(middleOf(other.span) - middleOf(end.span)) * Math.PI) / 2;
  const point = ({ card, span, side }: TableEnd): Point => {
    const placed = cards[card]!;
    return { x: placed.x + (side === "right" ? placed.card.width : 0), y: placed.y + middleOf(span) };
  };
  const [here, there] = [point(end), point(other)];
  return Math.atan2(there.y - here.y, end.side === "right" ? there.x - here.x : here.x - there.x);
}

/**
 * The points, each routed on the grid line nearest it, unless an earlier
 * point on the same side of the same table took that one, or one past it:
 * then on the next one down. Points keep their order down each side.
 */
function onGridLines(points: readonly Unplaced[], grid: Grid): OnGrid[] {
  const bySide = new Map<string, Unplaced[]>();
  for (const point of points) {
    const key = `${point.card} ${point.side}`;
    bySide.set(key, [...(bySide.get(key) ?? []), point]);
  }
  const placed: OnGrid[] = [];
  for (const side of bySide.values()) {
    let last = -Infinity;
    for (const point of [...side].sort((a, b) => a.y - b.y)) {
      const row = Math.max(Math.round((point.y - grid.y0) / grid.step), last + 1);
      last = row;
      placed.push({ ...point, gridY: grid.y0 + row * grid.step });
    }
  }
  return placed;
}

/**
 * Moves each end of every line between tables from the grid line it was
 * routed on to its own point, changing `routes` in place: the route's first
 * or last run moves up or down with it, and the run after it grows or
 * shrinks to meet it.
 *
 * A route that runs straight across, or would step less than a grid step
 * on its way across, stays straight instead: its two points are less than
 * a step apart, so one end meets its row a few px off its middle, still
 * well within it. That's its `to` end, or else its `from` end, when no
 * other line shares that end's point and it comes no nearer another point
 * on its side of its table than points of different statuses at one row
 * keep apart, so their marks stay apart; when neither may move, the route
 * steps across halfway.
 */
export function onTheirRows(routes: Point[][], points: readonly TablePoint[]): void {
  const exact = new Map<string, { y: number; shared: number; point: TablePoint }>();
  for (const point of points) for (const { line, end } of point.members) exact.set(`${line} ${end}`, { y: point.y, shared: point.members.length, point });
  /** Whether the end at `point`, which no other line shares, may move to `y`. */
  const movable = ({ point, shared }: { point: TablePoint; shared: number }, y: number) =>
    shared === 1 && points.every((other) => other === point || other.card !== point.card || other.side !== point.side || Math.abs(other.y - y) >= STATUS_PITCH);
  routes.forEach((route, i) => {
    const [from, to] = [exact.get(`${i} from`), exact.get(`${i} to`)];
    if (from === undefined || to === undefined || route.length < 2) return;
    const last = route.length - 1;
    // A step: out of one table, a little up or down, and on into the other, on the way it was going.
    const step =
      last === 3 &&
      Math.sign(route[1]!.x - route[0]!.x) === Math.sign(route[3]!.x - route[2]!.x) &&
      Math.abs(route[2]!.y - route[1]!.y) <= STRAIGHT &&
      Math.abs(from.y - to.y) < STRAIGHT;
    const across = last === 1 || step;
    const y = from.y === to.y ? undefined : movable(to, from.y) ? from.y : movable(from, to.y) ? to.y : undefined;
    if (across && y !== undefined) {
      routes[i] = [
        { x: route[0]!.x, y },
        { x: route[last]!.x, y },
      ];
      return;
    }
    if (last === 1 && from.y !== to.y) {
      const x = (route[0]!.x + route[1]!.x) / 2;
      routes[i] = [
        { x: route[0]!.x, y: from.y },
        { x, y: from.y },
        { x, y: to.y },
        { x: route[1]!.x, y: to.y },
      ];
      return;
    }
    route[0] = { ...route[0]!, y: from.y };
    route[1] = { ...route[1]!, y: from.y };
    route[last] = { ...route[last]!, y: to.y };
    route[last - 1] = { ...route[last - 1]!, y: to.y };
    routes[i] = tidied(route);
  });
}

/** A route with repeated points, and points in the middle of a straight run, left out. */
function tidied(points: readonly Point[]): Point[] {
  const distinct = points.filter((p, k) => k === 0 || p.x !== points[k - 1]!.x || p.y !== points[k - 1]!.y);
  return distinct.filter((p, k) => {
    if (k === 0 || k === distinct.length - 1) return true;
    const [a, b] = [distinct[k - 1]!, distinct[k + 1]!];
    return !((a.x === p.x && p.x === b.x) || (a.y === p.y && p.y === b.y));
  });
}
