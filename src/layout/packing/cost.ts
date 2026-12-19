/**
 * What packing weighs a picture by: the gaps along lines between joined
 * cards, the picture's size and how far it is from a screen's shape, and
 * how often straight lines from card middle to card middle cross. Lower
 * is better. It's kept up to date as cards move, so trying a card at a spot
 * only weighs what moving that card changes.
 */
import type { Box } from "../../geometry";
import { offShape } from "../geometry";
import type { Frame } from "../model";
import { sideGap } from "../tables";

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

/**
 * Where down its two tables a line between tables attaches, by its place in
 * the list of lines: from the top of its `from` table, and of its `to`
 * table. None for any other line.
 */
export type LinkRows = readonly (readonly [number, number] | undefined)[];

/**
 * The cost of a picture. Each line between two cards costs the gap between
 * their boxes, across and along, as a line runs between the sides that face
 * each other; a line between tables, how far it runs from one's row to the
 * other's, side to side (see `tables.ts`), so joined tables pack side by
 * side with their rows level. The picture costs its width plus its height, and how far its
 * shape is from anything between square and 16:9 wide: taller than square,
 * or wider than 16:9, costs that much more. Both are of the whole picture,
 * drawn in its frame. Each two lines that would cross, run straight between
 * their cards' middles, cost CROSSING, when crossings are counted.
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
      this.gaps[k] = this.gapOf(k, spots[a]!, spots[b]!);
      this.lineGaps += this.gaps[k]!;
    });
    this.crossings = counted ? countCrossings(spots, links) : 0;
    const weight = Math.max(1, links.length);
    this.sizeWeight = SIZE_WEIGHT * weight;
    this.shapeWeight = SHAPE_WEIGHT * weight;
  }

  /** The cost of the picture as it is. */
  get total(): number {
    return this.lineGaps + this.ofBounds(boundsOf(this.spots)) + CROSSING * this.crossings;
  }

  /** How many crossings card `c`'s lines make with other lines, with it at (`x`, `y`): none when they aren't counted. */
  crossingsOf(c: number, x: number, y: number): number {
    if (!this.counted) return 0;
    const { spots, links } = this;
    const spot = spots[c]!;
    const mid = { x: x + spot.width / 2, y: y + spot.height / 2 };
    const middles = spots.map(middle);
    let found = 0;
    for (const other of this.partners[c]!) {
      for (let m = 0; m < links.length; m++) {
        const [p, q] = links[m]!;
        if (p === c || q === c || p === other || q === other) continue;
        if (crosses(mid, middles[other]!, middles[p]!, middles[q]!)) found++;
      }
    }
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
    let lineGaps = this.lineGaps;
    for (let n = 0; n < own.length; n++) {
      const o = this.spots[partners[n]!]!;
      const rows = this.rows[own[n]!];
      if (rows) {
        const moved = { x, y, width, height };
        const [from, to] = this.links[own[n]!]![0] === c ? [moved, o] : [o, moved];
        lineGaps += sideGap(from, rows[0], to, rows[1]) - this.gaps[own[n]!]!;
        continue;
      }
      const across = Math.max(0, x - (o.x + o.width), o.x - (x + width));
      const along = Math.max(0, y - (o.y + o.height), o.y - (y + height));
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
      const gap = this.gapOf(k, this.spots[a]!, this.spots[b]!);
      this.lineGaps += gap - this.gaps[k]!;
      this.gaps[k] = gap;
    }
  }

  /** What line `k`, between cards at `a` and `b`, costs: the gap between them, or for a line between tables, how far it runs. */
  private gapOf(k: number, a: Box, b: Box): number {
    const rows = this.rows[k];
    return rows ? sideGap(a, rows[0], b, rows[1]) : gapBetween(a, b);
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

function middle(s: Spot): { x: number; y: number } {
  return { x: s.x + s.width / 2, y: s.y + s.height / 2 };
}

/** Whether the run from `a` to `b` crosses the run from `c` to `d`, each strictly inside the other. */
function crosses(a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }, d: { x: number; y: number }): boolean {
  const side = (p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

/** How many pairs of lines with no card in common cross, run straight between their cards' middles. */
function countCrossings(spots: readonly Spot[], links: readonly (readonly [number, number])[]): number {
  let found = 0;
  for (let i = 0; i < links.length; i++) {
    const [a, b] = links[i]!;
    for (let j = i + 1; j < links.length; j++) {
      const [c, d] = links[j]!;
      if (a === c || a === d || b === c || b === d) continue;
      if (crosses(middle(spots[a]!), middle(spots[b]!), middle(spots[c]!), middle(spots[d]!))) found++;
    }
  }
  return found;
}
