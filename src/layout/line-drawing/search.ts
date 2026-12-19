/**
 * The search for one line's route: an A* search over the routing grid, from
 * any of the places it may leave its first card to any of the places it may
 * reach its second, at right angles, never through a blocked point, never
 * along a line of another status and never turning straight back. Each step
 * costs 1, and more for bending, for running along another line, for
 * crossing one and for running close by a card. Its state is a grid point
 * and the way the line runs into it, so bends are costed where they happen.
 */
import { DX, DY, reverse, type Dir, type Grid } from "./grid";

/**
 * What each step costs beyond 1, the cost of a step's length: a bend, a step
 * along a line already there, a step across one, and a step close by a card.
 */
export const STEP_COSTS = { bend: 10, share: 6, cross: 9, hug: 0.5 } as const;

/**
 * How much a quick search weighs its guess of what a route still costs: a
 * route it finds costs at most this many times the cheapest, and in
 * practice about as much, after looking at about a third as many points.
 */
const QUICK_TRUST = 1.5;

/**
 * How many states a searcher's quick searches may look at, all told, before
 * the rest weigh their guess ROUGH_TRUST times: they then take a few more
 * bends, but look at far fewer points. Most drawings stay well under it.
 * One whose lines run a long way round the cards, such as when many cards
 * are placed at the picture's edges and spread it out, can have searches
 * that each look at most of the picture, and would otherwise take many
 * times as long to draw as the speed target allows. Counting states rather
 * than time keeps the same input drawing the same way every time.
 */
const QUICK_LOOKS = 12_000_000;
const ROUGH_TRUST = 6;

/** One place a route may start or end: a grid point, the way the route runs there, and what using it costs. */
export interface Terminal {
  readonly cell: number;
  readonly dir: Dir;
  readonly cost: number;
}

/** The columns and rows a search keeps to, inclusive. */
export interface Window {
  readonly i0: number;
  readonly j0: number;
  readonly i1: number;
  readonly j1: number;
}

/**
 * What a route keeps to beyond the grid's blocked points: its lane, which
 * it may run along no other lane in, and grid points it may end at but
 * never run through, such as the trees of lines it shares an end with.
 */
export interface Keeps {
  readonly lane: number;
  /** None when the route may run through every free point. */
  readonly closed?: (cell: number) => boolean;
  /** Grid points the route may neither run through nor cross, such as those of a line it mustn't cross: none when there are none. */
  readonly walls?: (cell: number) => boolean;
}

/** The route found: the grid points it runs through, and which start and which goal it uses, by their place in the lists. */
export interface Found {
  readonly cells: readonly number[];
  readonly start: number;
  readonly goal: number;
}

/**
 * A search over one grid, keeping its working arrays between searches, so
 * routing many lines doesn't fill memory with fresh ones.
 */
export class Searcher {
  private readonly cost: Float64Array;
  private readonly prev: Int32Array;
  private readonly stamps: Uint32Array;
  private stamp = 0;

  /**
   * A search over `grid`. With `quick`, it trusts its guess of what a route
   * still costs more than the guess deserves: it then finds a route nearly
   * as cheap as the cheapest, after looking at far fewer grid points, which
   * keeps big diagrams quick; and once its searches have looked at
   * QUICK_LOOKS states, it trusts the guess more still (see ROUGH_TRUST).
   */
  constructor(
    private readonly grid: Grid,
    quick = false,
    /** What a step across a line costs beyond 1: STEP_COSTS.cross unless said. */
    private readonly cross: number = STEP_COSTS.cross,
  ) {
    const states = grid.columns * grid.rows * 4;
    this.cost = new Float64Array(states);
    this.prev = new Int32Array(states);
    this.stamps = new Uint32Array(states);
    this.goalStamps = new Uint32Array(grid.columns * grid.rows);
    this.trust = quick ? QUICK_TRUST : 1;
    this.quick = quick;
  }

  private readonly quick: boolean;

  /** How many states its searches have looked at so far. */
  private looked = 0;

  /** Which grid points are goals of the search under way: those marked with its stamp. */
  private readonly goalStamps: Uint32Array;

  /** How much the guess of what a route still costs is weighed, at least 1. */
  private readonly trust: number;

  /**
   * The cheapest route from one of `starts` to one of `goals` within
   * `window`, or none: with a quick search, one nearly as cheap, or a little
   * less so once the searcher has looked at QUICK_LOOKS states. A route
   * reaches a goal running the goal's way, or across it, turning there for
   * the cost of a bend; never against it.
   */
  route(starts: readonly Terminal[], goals: readonly Terminal[], window: Window, { lane, closed, walls }: Keeps): Found | undefined {
    const { grid } = this;
    const { columns } = grid;
    const trust = this.quick && this.looked > QUICK_LOOKS ? ROUGH_TRUST : this.trust;
    const stamp = ++this.stamp;
    const heap = new Heap();
    const goalsAt = new Map<number, number[]>();
    goals.forEach((goal, k) => {
      goalsAt.set(goal.cell, [...(goalsAt.get(goal.cell) ?? []), k]);
      this.goalStamps[goal.cell] = stamp;
    });
    const gi = goals.map((g) => grid.column(g.cell));
    const gj = goals.map((g) => grid.row(g.cell));
    const [gi0, gi1, gj0, gj1] = [Math.min(...gi), Math.max(...gi), Math.min(...gj), Math.max(...gj)];
    // Steps left to the nearest goal's box, and a bend when it lies off both ways: never more than the route still costs.
    const ahead = (cell: number) => {
      const i = cell % columns;
      const j = (cell - i) / columns;
      const across = Math.max(0, gi0 - i, i - gi1);
      const down = Math.max(0, gj0 - j, j - gj1);
      return across + down + (across > 0 && down > 0 ? STEP_COSTS.bend : 0);
    };
    // The best way found to finish at each goal: its cost and the state before it.
    const finished = goals.map(() => ({ cost: Infinity, from: -1 }));
    // A route may reach a goal running across the goal's way, turning there, as it may leave a start.
    const offerGoals = (cell: number, dir: Dir, state: number, cost: number) => {
      // Asked at every step, so most cells are turned away without a lookup.
      if (this.goalStamps[cell] !== stamp) return;
      for (const k of goalsAt.get(cell)!) {
        const goal = goals[k]!;
        if (dir === reverse(goal.dir)) continue;
        const total = cost + goal.cost + (dir === goal.dir ? 0 : STEP_COSTS.bend);
        if (total >= finished[k]!.cost) continue;
        finished[k] = { cost: total, from: state };
        heap.push(total, -(k + 1));
      }
    };
    const startOf = new Map<number, number>();
    starts.forEach((start, k) => {
      const state = start.cell * 4 + start.dir;
      if (this.stamps[state] === stamp && this.cost[state]! <= start.cost) return;
      this.stamps[state] = stamp;
      this.cost[state] = start.cost;
      this.prev[state] = -1;
      startOf.set(state, k);
      heap.push(start.cost + trust * ahead(start.cell), state);
      offerGoals(start.cell, start.dir, state, start.cost);
    });

    while (heap.size > 0) {
      const key = heap.topKey();
      const state = heap.pop();
      if (state < 0) {
        const k = -state - 1;
        if (key !== finished[k]!.cost) continue;
        const cells: number[] = [];
        let first = finished[k]!.from;
        for (let s = first; s !== -1; s = this.prev[s]!) {
          cells.push(s >> 2);
          first = s;
        }
        return { cells: cells.reverse(), start: startOf.get(first)!, goal: k };
      }
      const cell = state >> 2;
      const dir = (state & 3) as Dir;
      const cost = this.cost[state]!;
      if (key > cost + trust * ahead(cell) + 1e-9) continue;
      this.looked++;
      const i = cell % columns;
      const j = (cell - i) / columns;
      for (let turn = 0; turn < 4; turn++) {
        const next = turn as Dir;
        if (next === reverse(dir)) continue;
        const [ni, nj] = [i + DX[next], j + DY[next]];
        if (ni < window.i0 || nj < window.j0 || ni > window.i1 || nj > window.j1) continue;
        const to = nj * columns + ni;
        if (grid.blocked[to] || walls?.(to)) continue;
        const level = next === 1 || next === 3;
        if (!grid.inLane(to, level, lane)) continue;
        // A closed point is on the route's own tree: meeting the lines there joins them, so costs nothing more.
        const stop = closed !== undefined && closed(to);
        const along = stop ? 0 : level ? grid.level[to]! : grid.upright[to]!;
        const across = stop ? 0 : level ? grid.upright[to]! : grid.level[to]!;
        const step =
          1 +
          (next === dir ? 0 : STEP_COSTS.bend) +
          (grid.hug[to] ? STEP_COSTS.hug : 0) +
          STEP_COSTS.share * along +
          this.cross * across;
        const nextState = to * 4 + next;
        const nextCost = cost + step;
        if (this.stamps[nextState] === stamp && this.cost[nextState]! <= nextCost) continue;
        this.stamps[nextState] = stamp;
        this.cost[nextState] = nextCost;
        this.prev[nextState] = state;
        // A closed point may end the route, but the route never runs on from it.
        if (!stop) heap.push(nextCost + trust * ahead(to), nextState);
        offerGoals(to, next, nextState, nextCost);
      }
    }
    return undefined;
  }
}

/** A binary min-heap of numbers by key. Equal keys come out in an order fixed by the pushes and pops alone. */
class Heap {
  private readonly keys: number[] = [];
  private readonly values: number[] = [];

  get size(): number {
    return this.keys.length;
  }

  topKey(): number {
    return this.keys[0]!;
  }

  push(key: number, value: number): void {
    const { keys, values } = this;
    let i = keys.length;
    keys.push(key);
    values.push(value);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (keys[parent]! <= key) break;
      keys[i] = keys[parent]!;
      values[i] = values[parent]!;
      i = parent;
    }
    keys[i] = key;
    values[i] = value;
  }

  pop(): number {
    const { keys, values } = this;
    const top = values[0]!;
    const lastKey = keys.pop()!;
    const lastValue = values.pop()!;
    const n = keys.length;
    if (n === 0) return top;
    let i = 0;
    for (;;) {
      const left = 2 * i + 1;
      if (left >= n) break;
      const right = left + 1;
      const child = right < n && keys[right]! < keys[left]! ? right : left;
      if (keys[child]! >= lastKey) break;
      keys[i] = keys[child]!;
      values[i] = values[child]!;
      i = child;
    }
    keys[i] = lastKey;
    values[i] = lastValue;
    return top;
  }
}
