/**
 * Spreading lines that run side by side through a gap between two cards.
 * The search keeps lines short and off each other, but it lets lines run
 * along a gap one grid step apart, bunched in its middle, however wide the
 * gap is. Once every line is routed, each gap's lanes, the places across
 * it where lines run along it, are moved apart to LANE, or as far as the
 * gap allows, keeping their order, so no two lines cross that didn't, and
 * each moving as little as that takes (see `apart`).
 *
 * A lane moves with every line on it, so the lines into one triangle stay
 * one tree. It never moves into a card's clearance, nor past a bend on
 * either side of it, and a line's first or last run, out of its card,
 * only ever grows, so the mark and the count there keep their room. A gap
 * whose lanes can't all move like that is left as it is.
 */
import type { Box, Point } from "../../geometry";
import { crossings } from "../scene-cost";
import { CARD_CLEARANCE } from "../spacing";
import { gapsAcross, LANE, type Gap, type Short } from "./busy";

/** One run of a route along a gap: the route, and the run's first point. */
interface Run {
  readonly route: number;
  readonly k: number;
}

/** A lane: where across the gap it is, its runs, and how far it may move each way. */
interface Lane {
  readonly at: number;
  readonly runs: Run[];
  lo: number;
  hi: number;
}

/** How far a line's ends must run straight out of their cards before it may turn. */
export interface EndRuns {
  readonly from: number;
  readonly to: number;
}

/**
 * Spreads the lanes in every gap among `cards`, changing `routes` in place,
 * keeping each line's ends running out of their cards as far as `endRuns`
 * says, or as far as they do now when it doesn't say. Lanes stay on the
 * grid the lines were routed on, `step` apart from 0, the least room
 * between two lanes. What comes back is how much wider each gap too narrow
 * to spread its lanes would need to be.
 */
export function nudge(cards: readonly Box[], routes: Point[][], endRuns: readonly (EndRuns | undefined)[], step: number): Short[] {
  const shorts: Short[] = [];
  for (const axis of ["x", "y"] as const) {
    for (const gap of joined(gapsAcross(cards, axis))) {
      const short = spread(gap, axis, cards, routes, endRuns, step);
      if (short > 0) shorts.push({ axis, gap, size: short });
    }
  }
  return shorts;
}

/**
 * The gaps, with those between the same two edges joined into one, from
 * where the first starts to where the last ends: a column of cards beside
 * another makes a gap between each two that face, and the lines along it
 * run past them all, so its lanes move as one.
 */
function joined(gaps: readonly Gap[]): Gap[] {
  const byEdges = new Map<string, Gap>();
  for (const gap of gaps) {
    const key = `${gap.from} ${gap.to}`;
    const there = byEdges.get(key);
    byEdges.set(key, there ? { ...there, start: Math.min(there.start, gap.start), end: Math.max(there.end, gap.end) } : gap);
  }
  return [...byEdges.values()].sort((a, b) => a.from - b.from || a.start - b.start || a.to - b.to);
}

/**
 * Spreads the lanes along one gap across `axis` LANE apart, if any two are
 * closer and they can all move as far as they need to. When the room they, or
 * any one of them, may move in is too narrow, nothing moves, and what comes
 * back is how much more room they'd need: else 0.
 */
function spread(gap: Gap, axis: "x" | "y", cards: readonly Box[], routes: Point[][], endRuns: readonly (EndRuns | undefined)[], step: number): number {
  const lanes = lanesIn(gap, axis, cards, routes, endRuns);
  if (lanes.length < 2 || lanes.every((lane, i) => i === 0 || lane.at - lanes[i - 1]!.at >= LANE)) return 0;
  const span = LANE * (lanes.length - 1);
  // The grid lines the first and last lanes may move to, at the furthest.
  const lo = Math.ceil(Math.max(lanes[0]!.lo, gap.from + CARD_CLEARANCE) / step) * step;
  const hi = Math.floor(Math.min(lanes.at(-1)!.hi, gap.to - CARD_CLEARANCE) / step) * step;
  if (span > hi - lo) return Math.max(LANE, span - (hi - lo));
  // Each lane moved as little as it can be; failing that, the lanes centred where they are now, moved inside their room as a whole.
  const middle = lanes.reduce((sum, lane) => sum + lane.at, 0) / lanes.length;
  const first = Math.min(Math.max(middle - span / 2, lo), hi - span);
  const centred = lanes.map((_, i) => first + i * LANE);
  const least = apart(lanes.map((lane) => lane.at), lo, hi);
  let short = 0;
  for (const wanted of [least, centred]) {
    const at = placed(lanes, wanted, step);
    if (typeof at !== "number" && moved(lanes, at, axis, routes, step)) return 0;
    short = typeof at === "number" ? at : 0;
  }
  return short;
}

/**
 * Where each lane goes, on the grid lines run on, as near `wanted` as its
 * room lets it and LANE past the one before; or, when a lane is held back
 * by its own bends, how much wider the gap needs to be for it.
 */
function placed(lanes: readonly Lane[], wanted: readonly number[], step: number): number[] | number {
  const at: number[] = [];
  for (const [i, lane] of lanes.entries()) {
    const [least, most] = lane.lo === lane.hi ? [lane.lo, lane.hi] : [Math.ceil(lane.lo / step) * step, Math.floor(lane.hi / step) * step];
    const place = Math.max(Math.min(onGrid(wanted[i]!, step), most), least, i === 0 ? -Infinity : at[i - 1]! + LANE);
    // A lane held back by its own bends: the gap needs to be as much wider as it falls short.
    if (place > most) return Math.max(LANE, Math.ceil((place - most) / step) * step);
    at.push(place);
  }
  return at;
}

/**
 * Moves each lane to `at`, changing `routes` in place, unless that makes
 * its lines cross more, or run along another line: then they're left as
 * they were. Whether they moved.
 */
function moved(lanes: readonly Lane[], at: readonly number[], axis: "x" | "y", routes: Point[][], step: number): boolean {
  const touched = [...new Set(lanes.flatMap((lane) => lane.runs.map(({ route }) => route)))];
  const before = touched.map((r) => routes[r]!.map((p) => ({ ...p })));
  const crossedBefore = crossingsWith(touched, routes);
  lanes.forEach((lane, i) => {
    for (const { route, k } of lane.runs) {
      const points = routes[route]!;
      points[k] = { ...points[k]!, [axis]: at[i]! };
      points[k + 1] = { ...points[k + 1]!, [axis]: at[i]! };
    }
  });
  if (crossingsWith(touched, routes) <= crossedBefore && !overlapsOthers(lanes, at, axis, routes, step)) return true;
  touched.forEach((r, i) => (routes[r] = before[i]!));
  return false;
}

/**
 * Where lanes now at `at`, in order, go to be LANE apart, each as near
 * where it is as it can be, all between `lo` and `hi`: lanes nearer each
 * other than that move apart as a block, centred where they are, and a lane
 * already far enough from the others stays where it is, so no line runs
 * further out of its way than its neighbours need.
 */
function apart(at: readonly number[], lo: number, hi: number): number[] {
  /** Lanes that move as one, LANE apart: how many, and where each is, less its place in the block in LANEs, all added up. */
  type Block = { count: number; sum: number };
  const blocks: Block[] = [];
  // Where a block's first lane goes: as near as it can be to where its lanes are, on average, inside the room.
  const start = ({ count, sum }: Block) => Math.min(Math.max(sum / count, lo), hi - (count - 1) * LANE);
  for (const where of at) {
    blocks.push({ count: 1, sum: where });
    // A block that runs into the one before it joins it.
    while (blocks.length > 1 && start(blocks.at(-2)!) + blocks.at(-2)!.count * LANE > start(blocks.at(-1)!)) {
      const last = blocks.pop()!;
      const before = blocks.pop()!;
      blocks.push({ count: before.count + last.count, sum: before.sum + last.sum - last.count * before.count * LANE });
    }
  }
  return blocks.flatMap((block) => Array.from({ length: block.count }, (_, k) => start(block) + k * LANE));
}

/** The grid line nearest `at`: lines run on grid lines `step` apart, from 0. */
function onGrid(at: number, step: number): number {
  return Math.round(at / step) * step;
}

/**
 * The lanes along a gap, in order across it: every run of a route that
 * runs along it, inside it, grouped by where it is across it, with how far
 * each lane may move. A lane with a run that ends a route can't move at all.
 */
function lanesIn(gap: Gap, axis: "x" | "y", cards: readonly Box[], routes: readonly Point[][], endRuns: readonly (EndRuns | undefined)[]): Lane[] {
  const c = axis;
  const a = axis === "x" ? "y" : "x";
  const byAt = new Map<number, Lane>();
  routes.forEach((points, route) => {
    for (let k = 0; k + 1 < points.length; k++) {
      const [p, q] = [points[k]!, points[k + 1]!];
      if (p[c] !== q[c] || p[c] <= gap.from || p[c] >= gap.to) continue;
      const [lo, hi] = [Math.min(p[a], q[a]), Math.max(p[a], q[a])];
      if (hi <= gap.start || lo >= gap.end) continue;
      const lane = byAt.get(p[c]) ?? { at: p[c], runs: [], lo: -Infinity, hi: Infinity };
      byAt.set(p[c], lane);
      lane.runs.push({ route, k });
    }
  });
  for (const lane of byAt.values()) {
    for (const { route, k } of lane.runs) {
      const [least, most] = room(routes[route]!, k, c, a, cards, endRuns[route], byAt);
      lane.lo = Math.max(lane.lo, least);
      lane.hi = Math.min(lane.hi, most);
    }
  }
  return [...byAt.values()].sort((p, q) => p.at - q.at);
}

/**
 * How far a run, from point `k` of `points`, may move across, along `c`:
 * clear of every card beside it by CARD_CLEARANCE, on the same side of the
 * bends before and after it, unless they're on lanes that move too, as
 * the lanes keep their order, and keeping a route's first and last runs
 * at least as long as `runs` says. Not at all when it is a first or last
 * run itself.
 */
function room(
  points: readonly Point[],
  k: number,
  c: "x" | "y",
  a: "x" | "y",
  cards: readonly Box[],
  runs: EndRuns | undefined,
  lanes: ReadonlyMap<number, Lane>,
): [number, number] {
  const at = points[k]![c];
  if (k === 0 || k + 2 === points.length) return [at, at];
  let [lo, hi] = [-Infinity, Infinity];
  const [from, to] = [Math.min(points[k]![a], points[k + 1]![a]), Math.max(points[k]![a], points[k + 1]![a])];
  for (const box of cards) {
    const [bLo, bHi] = a === "y" ? [box.y, box.y + box.height] : [box.x, box.x + box.width];
    if (bHi < from - CARD_CLEARANCE || bLo > to + CARD_CLEARANCE) continue;
    const [cLo, cHi] = c === "x" ? [box.x, box.x + box.width] : [box.y, box.y + box.height];
    if (cHi <= at) lo = Math.max(lo, cHi + CARD_CLEARANCE);
    else if (cLo >= at) hi = Math.min(hi, cLo - CARD_CLEARANCE);
  }
  const last = points.length - 1;
  for (const bend of [k - 1, k + 2]) {
    const there = points[bend]![c];
    // A first or last run keeps the length its mark and count need: past it, the lane may move toward its card.
    const isEnd = bend === 0 || bend === last;
    if (!isEnd && lanes.has(there)) continue;
    const end = bend === 0 ? runs?.from : bend === last ? runs?.to : undefined;
    const keep = isEnd ? (end ?? Math.abs(at - there)) : 1;
    if (there < at) lo = Math.max(lo, there + keep);
    else if (there > at) hi = Math.min(hi, there - keep);
  }
  return [lo, hi];
}

/** How many times the routes `touched` cross any route. */
function crossingsWith(touched: readonly number[], routes: readonly Point[][]): number {
  let found = 0;
  for (const r of touched) for (const [o, other] of routes.entries()) if (o !== r) found += crossings([routes[r]!, other]);
  return found;
}

/** Whether a lane, moved, runs along another route's run that isn't in a lane being moved. */
function overlapsOthers(lanes: readonly Lane[], at: readonly number[], axis: "x" | "y", routes: readonly Point[][], step: number): boolean {
  const c = axis;
  const a = axis === "x" ? "y" : "x";
  const moved = new Set(lanes.flatMap((lane) => lane.runs.map(({ route, k }) => `${route} ${k}`)));
  return lanes.some((lane, i) =>
    lane.runs.some(({ route, k }) => {
      const [lo, hi] = [Math.min(routes[route]![k]![a], routes[route]![k + 1]![a]), Math.max(routes[route]![k]![a], routes[route]![k + 1]![a])];
      return routes.some((points, r) =>
        points.slice(1).some((q, j) => {
          const p = points[j]!;
          if (moved.has(`${r} ${j}`) || p[c] !== q[c] || Math.abs(p[c] - at[i]!) >= step) return false;
          return Math.min(hi, Math.max(p[a], q[a])) - Math.max(lo, Math.min(p[a], q[a])) > 0;
        }),
      );
    }),
  );
}
