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
 * The cost of a picture. Each line between two cards costs the gap between
 * their boxes, across and along, as a line runs between the sides that face
 * each other: for a card packed with its notes, the box of the card itself
 * within its block (its `core`). The picture costs its width plus its
 * height, and how far its shape is from anything between square and 16:9
 * wide: taller than square, or wider than 16:9, costs that much more. Both are of the whole picture,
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
      this.gaps[k] = gapBetween(this.coreOf(a), this.coreOf(b));
      this.lineGaps += this.gaps[k]!;
    });
    this.crossings = counted ? countCrossings(spots.map((_, i) => this.coreOf(i)), links) : 0;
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
    const core = this.coreAt(c, x, y);
    const mid = middle(core);
    const middles = spots.map((_, i) => middle(this.coreOf(i)));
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
    // Weighed for every spot tried, so it builds no objects but for cards packed with notes.
    const { width, height } = this.spots[c]!;
    const own = this.byCard[c]!;
    const partners = this.partners[c]!;
    const core = this.cores[c];
    const [cx, cy, cw, ch] = core ? [x + core.x, y + core.y, core.width, core.height] : [x, y, width, height];
    let lineGaps = this.lineGaps;
    for (let n = 0; n < own.length; n++) {
      const o = this.cores[partners[n]!] ? this.coreOf(partners[n]!) : this.spots[partners[n]!]!;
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
      const gap = gapBetween(this.coreOf(a), this.coreOf(b));
      this.lineGaps += gap - this.gaps[k]!;
      this.gaps[k] = gap;
    }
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

/** How many pairs of lines with no card in common cross, run straight between their cards' middles. */
function countCrossings(spots: readonly Box[], links: readonly (readonly [number, number])[]): number {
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
