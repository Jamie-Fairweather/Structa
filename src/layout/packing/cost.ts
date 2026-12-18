/**
 * What packing weighs a picture by: the gaps along lines between joined
 * cards, the picture's size and how far it is from a screen's shape. Lower
 * is better. It's kept up to date as cards move, so trying a card at a spot
 * only weighs what moving that card changes.
 */
import type { Box } from "../../geometry";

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
const SHAPE_WEIGHT = 0.075;

/** The widest a picture may be, for its height, before its shape counts against it: a 16:9 screen. */
const WIDEST = 16 / 9;

/**
 * The cost of a picture. Each line between two cards costs the gap between
 * their boxes, across and along, as a line runs between the sides that face
 * each other. The picture costs its width plus its height, and how far its
 * shape is from anything between square and 16:9 wide: taller than square,
 * or wider than 16:9, costs that much more.
 */
export class PackingCost {
  private readonly byCard: number[][];
  private readonly gaps: Float64Array;
  private lineGaps = 0;
  private readonly sizeWeight: number;
  private readonly shapeWeight: number;

  constructor(
    private readonly spots: readonly Spot[],
    private readonly links: readonly (readonly [number, number])[],
  ) {
    this.byCard = spots.map(() => []);
    links.forEach(([a, b], k) => {
      this.byCard[a]!.push(k);
      if (b !== a) this.byCard[b]!.push(k);
    });
    this.gaps = new Float64Array(links.length);
    links.forEach(([a, b], k) => {
      this.gaps[k] = gapBetween(spots[a]!, spots[b]!);
      this.lineGaps += this.gaps[k]!;
    });
    const weight = Math.max(1, links.length);
    this.sizeWeight = SIZE_WEIGHT * weight;
    this.shapeWeight = SHAPE_WEIGHT * weight;
  }

  /** The cost of the picture as it is. */
  get total(): number {
    return this.lineGaps + this.ofBounds(boundsOf(this.spots));
  }

  /**
   * The cost with card `c` at (`x`, `y`) instead, given `others`, the bounds
   * of every other card: none when it's the only one.
   */
  at(c: number, x: number, y: number, others: Bounds | undefined): number {
    const spot = this.spots[c]!;
    const moved = { x, y, width: spot.width, height: spot.height };
    let lineGaps = this.lineGaps;
    for (const k of this.byCard[c]!) {
      const [a, b] = this.links[k]!;
      const other = this.spots[a === c ? b : a]!;
      lineGaps += gapBetween(moved, other) - this.gaps[k]!;
    }
    const own = { left: x, top: y, right: x + spot.width, bottom: y + spot.height };
    return lineGaps + this.ofBounds(others ? union(others, own) : own);
  }

  /** Brings the line gaps up to date once card `c` has moved. */
  moved(c: number): void {
    for (const k of this.byCard[c]!) {
      const [a, b] = this.links[k]!;
      const gap = gapBetween(this.spots[a]!, this.spots[b]!);
      this.lineGaps += gap - this.gaps[k]!;
      this.gaps[k] = gap;
    }
  }

  /** The bounds of every card but `c`: none when it's the only one. */
  othersBounds(c: number): Bounds | undefined {
    return boundsOf(this.spots.filter((_, i) => i !== c));
  }

  private ofBounds(bounds: Bounds | undefined): number {
    if (!bounds) return 0;
    const width = bounds.right - bounds.left;
    const height = bounds.bottom - bounds.top;
    const offShape = Math.max(0, height - width) + Math.max(0, width - WIDEST * height);
    return this.sizeWeight * (width + height) + this.shapeWeight * offShape;
  }
}

/** The gap between two boxes, across and along: how far a line between their facing sides runs. */
function gapBetween(a: Box, b: Box): number {
  const across = Math.max(0, a.x - (b.x + b.width), b.x - (a.x + a.width));
  const along = Math.max(0, a.y - (b.y + b.height), b.y - (a.y + a.height));
  return across + along;
}

function union(a: Bounds, b: Bounds): Bounds {
  return { left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) };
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
