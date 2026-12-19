/**
 * What packing weighs a picture by: the gaps along lines between joined
 * cards, the picture's size and how far it is from a screen's shape, and
 * how often lines cross, run straight from card middle to card middle, or
 * between tables, from row to row. Lower is better. It's kept up to date as
 * cards move, so trying a card at a spot only weighs what moving that card
 * changes.
 */
import type { Box, Point } from "../../geometry";
import { offShape } from "../geometry";
import type { Frame } from "../model";
import { sideGap, sidesBetween } from "../tables";

/** A card's box, where packing has moved it so far. */
export interface Spot {
  x: number;
  y: number;
  readonly width: number;
  readonly height: number;
}

/** The edges of the box round some cards. */
export interface Bounds {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * How much the picture's size weighs, and how much its shape, per line. A
 * picture with more lines can spread a little further to keep them short;
 * one with none still packs.
 */
const SIZE_WEIGHT = 0.15;
const SHAPE_WEIGHT = 0.15;

/**
 * How much each crossing costs, as px of gap: two lines whose straight runs
 * between their cards' middles cross will likely cross when drawn.
 */
const CROSSING = 150;

/** How far past the further of two tables, one above the other, packing reckons a line between them runs round. */
const ROUND = 24;

/** A straight run of a line, as packing reckons it. */
type Run = readonly [Point, Point];

/**
 * Where down its two tables a line between tables attaches, by its place in
 * the list of lines: from the top of its `from` table, and of its `to`
 * table. None for any other line.
 */
export type LinkRows = readonly (readonly [number, number] | undefined)[];

/**
 * The cost of a picture. Each line between two cards costs the gap between
 * their boxes, across and along, as a line runs between the sides that face
 * each other: for a card packed with its notes, the box of the card itself
 * within its block (its `core`). A line between tables costs how far it runs from one's row to the
 * other's, side to side (see `tables.ts`), so joined tables pack side by
 * side with their rows level. The picture costs its width plus its height, and how far its
 * shape is from anything between square and 16:9 wide: taller than square,
 * or wider than 16:9, costs that much more. Both are of the whole picture,
 * drawn in its frame. Each two lines that would cross cost CROSSING, when
 * crossings are counted: lines run straight between their cards' middles,
 * and lines between tables as `runsOf` says.
 */
export class PackingCost {
  /** Each card's lines, by their place in the list, and the card at each one's other end. */
  private readonly byCard: number[][];
  private readonly partners: number[][];
  private readonly gaps: Float64Array;
  private lineGaps = 0;
  private crossings = 0;
  private readonly sizeWeight: number;
  private readonly shapeWeight: number;

  constructor(
    private readonly spots: readonly Spot[],
    private readonly links: readonly (readonly [number, number])[],
    private readonly frame: Frame,
    /** Whether crossings are counted: they take long to count, so big diagrams go without. */
    readonly counted: boolean,
    private readonly rows: LinkRows = [],
    /** Where in each card's box the card its lines join is, from the box's top-left corner: none for the whole box. */
    private readonly cores: readonly (Box | undefined)[] = [],
  ) {
    this.byCard = spots.map(() => []);
    this.partners = spots.map(() => []);
    links.forEach(([a, b], k) => {
      this.byCard[a]!.push(k);
      this.partners[a]!.push(b);
      if (b === a) return;
      this.byCard[b]!.push(k);
      this.partners[b]!.push(a);
    });
    this.gaps = new Float64Array(links.length);
    links.forEach(([a, b], k) => {
      this.gaps[k] = this.gapOf(k, this.coreOf(a), this.coreOf(b));
      this.lineGaps += this.gaps[k]!;
    });
    this.crossings = counted ? this.countCrossings() : 0;
    const weight = Math.max(1, links.length);
    this.sizeWeight = SIZE_WEIGHT * weight;
    this.shapeWeight = SHAPE_WEIGHT * weight;
  }

  /** The cost of the picture as it is. */
  get total(): number {
    return this.lineGaps + this.ofBounds(boundsOf(this.spots)) + CROSSING * this.crossings;
  }

  /** How many crossings card `c`'s lines make with other lines, and with each other, with it at (`x`, `y`): none when they aren't counted. */
  crossingsOf(c: number, x: number, y: number): number {
    if (!this.counted) return 0;
    const { spots, links } = this;
    const moved = this.coreAt(c, x, y);
    const at = (i: number): Box => (i === c ? moved : this.coreOf(i));
    const own = this.byCard[c]!;
    const ownRuns = own.map((k) => this.runsOf(k, at));
    let found = 0;
    own.forEach((k, n) => {
      for (let m = 0; m < links.length; m++) {
        const mine = own.indexOf(m);
        // Two of the card's own lines are counted once, from the first of them.
        if (m === k || (mine >= 0 && mine < n) || !this.mayCross(k, m)) continue;
        if (runsCross(ownRuns[n]!, mine >= 0 ? ownRuns[mine]! : this.runsOf(m, at))) found++;
      }
    });
    return found;
  }

  /** The weight of `crossings` crossings. */
  crossingCost(crossings: number): number {
    return CROSSING * crossings;
  }

  /**
   * The cost with card `c` at (`x`, `y`) instead, given `others`, the bounds
   * of every other card: none when it's the only one.
   */
  at(c: number, x: number, y: number, others: Bounds | undefined): number {
    // Weighed for every spot tried, so it builds no objects.
    const { width, height } = this.spots[c]!;
    const own = this.byCard[c]!;
    const partners = this.partners[c]!;
    const core = this.cores[c];
    const [cx, cy, cw, ch] = core ? [x + core.x, y + core.y, core.width, core.height] : [x, y, width, height];
    let lineGaps = this.lineGaps;
    for (let n = 0; n < own.length; n++) {
      const o = this.cores[partners[n]!] ? this.coreOf(partners[n]!) : this.spots[partners[n]!]!;
      const rows = this.rows[own[n]!];
      if (rows) {
        const moved = { x: cx, y: cy, width: cw, height: ch };
        const [from, to] = this.links[own[n]!]![0] === c ? [moved, o] : [o, moved];
        lineGaps += sideGap(from, rows[0], to, rows[1]) - this.gaps[own[n]!]!;
        continue;
      }
      const across = Math.max(0, cx - (o.x + o.width), o.x - (cx + cw));
      const along = Math.max(0, cy - (o.y + o.height), o.y - (cy + ch));
      lineGaps += across + along - this.gaps[own[n]!]!;
    }
    const wide = others ? Math.max(others.right, x + width) - Math.min(others.left, x) : width;
    const high = others ? Math.max(others.bottom, y + height) - Math.min(others.top, y) : height;
    return lineGaps + this.ofSize(wide, high) + CROSSING * this.crossings;
  }

  /** Brings the cost up to date once card `c` has moved, its lines crossing others `crossed` more times than before. */
  moved(c: number, crossed: number): void {
    this.crossings += crossed;
    for (const k of this.byCard[c]!) {
      const [a, b] = this.links[k]!;
      const gap = this.gapOf(k, this.coreOf(a), this.coreOf(b));
      this.lineGaps += gap - this.gaps[k]!;
      this.gaps[k] = gap;
    }
  }

  /** How many pairs of lines cross, of those that may (see `mayCross`). */
  private countCrossings(): number {
    const at = (i: number) => this.coreOf(i);
    const runs = this.links.map((_, k) => this.runsOf(k, at));
    let found = 0;
    for (let k = 0; k < runs.length; k++) for (let m = k + 1; m < runs.length; m++) if (this.mayCross(k, m) && runsCross(runs[k]!, runs[m]!)) found++;
    return found;
  }

  /**
   * Whether lines `k` and `m` are weighed for crossing: when they share no
   * card, or, both between tables, when they may leave a table they share
   * at different rows. Others meet at their card's middle, and never cross.
   */
  private mayCross(k: number, m: number): boolean {
    const [a, b] = this.links[k]!;
    const [c, d] = this.links[m]!;
    if (a !== c && a !== d && b !== c && b !== d) return true;
    return this.rows[k] !== undefined && this.rows[m] !== undefined;
  }

  /**
   * The runs packing reckons line `k` takes, each card's core where `at` says:
   * straight between its cards' middles, or for a line between tables, much
   * as line drawing runs it, from one's row to the other's at right angles:
   * out of the sides facing each other, across to the middle of the gap,
   * up or down and on across; or when the tables overlap across, out of one
   * side of both, past the further one and round.
   */
  private runsOf(k: number, at: (card: number) => Box): Run[] {
    const [a, b] = this.links[k]!;
    const [from, to] = [at(a), at(b)];
    const rows = this.rows[k];
    if (!rows) return [[middle(from), middle(to)]];
    const sides = sidesBetween(from, to);
    const start = { x: sides.from === "right" ? from.x + from.width : from.x, y: from.y + rows[0] };
    const end = { x: sides.to === "right" ? to.x + to.width : to.x, y: to.y + rows[1] };
    const x =
      sides.from !== sides.to ? (start.x + end.x) / 2 : sides.from === "right" ? Math.max(start.x, end.x) + ROUND : Math.min(start.x, end.x) - ROUND;
    const [out, back] = [
      { x, y: start.y },
      { x, y: end.y },
    ];
    return [
      [start, out],
      [out, back],
      [back, end],
    ];
  }

  /** What line `k`, between cards at `a` and `b`, costs: the gap between them, or for a line between tables, how far it runs. */
  private gapOf(k: number, a: Box, b: Box): number {
    const rows = this.rows[k];
    return rows ? sideGap(a, rows[0], b, rows[1]) : gapBetween(a, b);
  }

  /** The box of the card card `c`'s lines join, where it is now. */
  private coreOf(c: number): Box {
    const spot = this.spots[c]!;
    return this.coreAt(c, spot.x, spot.y);
  }

  /** The box of the card card `c`'s lines join, with `c` at (`x`, `y`). */
  private coreAt(c: number, x: number, y: number): Box {
    const core = this.cores[c];
    return core ? { x: x + core.x, y: y + core.y, width: core.width, height: core.height } : { x, y, width: this.spots[c]!.width, height: this.spots[c]!.height };
  }

  /** The bounds of every card but `c`: none when it's the only one. */
  othersBounds(c: number): Bounds | undefined {
    return boundsOf(this.spots.filter((_, i) => i !== c));
  }

  private ofBounds(bounds: Bounds | undefined): number {
    return bounds ? this.ofSize(bounds.right - bounds.left, bounds.bottom - bounds.top) : 0;
  }

  private ofSize(width: number, height: number): number {
    const w = Math.max(width, this.frame.least) + this.frame.width;
    const h = height + this.frame.height;
    return this.sizeWeight * (w + h) + this.shapeWeight * offShape(w, h);
  }
}

/** The gap between two boxes, across and along: how far a line between their facing sides runs. */
export function gapBetween(a: Box, b: Box): number {
  const across = Math.max(0, a.x - (b.x + b.width), b.x - (a.x + a.width));
  const along = Math.max(0, a.y - (b.y + b.height), b.y - (a.y + a.height));
  return across + along;
}

/** The bounds of some boxes: none for none. */
export function boundsOf(boxes: readonly Box[]): Bounds | undefined {
  if (boxes.length === 0) return undefined;
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const b of boxes) {
    left = Math.min(left, b.x);
    top = Math.min(top, b.y);
    right = Math.max(right, b.x + b.width);
    bottom = Math.max(bottom, b.y + b.height);
  }
  return { left, top, right, bottom };
}

function middle(s: Box): { x: number; y: number } {
  return { x: s.x + s.width / 2, y: s.y + s.height / 2 };
}

/** Whether the run from `a` to `b` crosses the run from `c` to `d`, each strictly inside the other. */
function crosses(a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }, d: { x: number; y: number }): boolean {
  const side = (p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

/** Whether any run of one line crosses any run of another. */
function runsCross(a: readonly Run[], b: readonly Run[]): boolean {
  for (const [p, q] of a) for (const [r, t] of b) if (crosses(p, q, r, t)) return true;
  return false;
}
