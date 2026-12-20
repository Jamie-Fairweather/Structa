/**
 * Geometry every layout stage shares: boxes that touch or hold one another,
 * the room lines keep out of round an area's name, how far a picture is
 * from a screen's shape, and moving a scene so its content's top-left
 * corner is at (0, 0).
 */
import type { Box, Point, Size } from "../geometry";
import { LABELS, type Frame, type LayoutArea, type LayoutCard, type LayoutLine, type PlacedArea, type PlacedCard, type RoutedLine, type Scene } from "./model";

/** The widest a picture may be, for its height, before its shape counts against it: a 16:9 screen. */
const WIDEST = 16 / 9;

/** The size of the whole picture round a layout `width` by `height`, drawn in `frame`. */
export function pictureSize(width: number, height: number, frame: Frame): Size {
  return { width: Math.max(width, frame.least) + frame.width, height: height + frame.height };
}

/**
 * How far a picture is from a screen's shape, in px: how much taller it is
 * than square, or wider than 16:9. Anything between is a good shape.
 */
export function offShape(width: number, height: number): number {
  return Math.max(0, height - width) + Math.max(0, width - WIDEST * height);
}

/** The room round an area's name that lines keep out of, from the box's top-left corner: its name's box and the clearance all round. */
export function nameRoom({ nameBox, nameClearance }: LayoutArea): Box {
  return {
    x: nameBox.x - nameClearance,
    y: nameBox.y - nameClearance,
    width: nameBox.width + 2 * nameClearance,
    height: nameBox.height + 2 * nameClearance,
  };
}

/** Whether two boxes share any area or touch, a segment's flat box included. */
export function overlaps(a: Box, b: Box): boolean {
  return a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;
}

/** Whether box `a` lies wholly within box `b`. */
export function inside(a: Box, b: Box): boolean {
  return a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height;
}

/** The box a straight run fills: flat for a level or upright run. */
export function segmentBox(a: Point, b: Point): Box {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
}

/** The other axis. */
export function across(axis: "x" | "y"): "x" | "y" {
  return axis === "x" ? "y" : "x";
}

/** A placed card's box. */
export function boxOf({ card, x, y }: PlacedCard<{ readonly width: number; readonly height: number }>): Box {
  return { x, y, width: card.width, height: card.height };
}

/** A box grown by `by` on every side. */
export function grown(box: Box, by: number): Box {
  return { x: box.x - by, y: box.y - by, width: box.width + 2 * by, height: box.height + 2 * by };
}

/** How long a route is, run by run. */
export function routeLength(points: readonly Point[]): number {
  let length = 0;
  for (let k = 1; k < points.length; k++) length += Math.abs(points[k]!.x - points[k - 1]!.x) + Math.abs(points[k]!.y - points[k - 1]!.y);
  return length;
}

/**
 * Boxes, each known by a number, filed by where they are in square buckets,
 * so that those near a box can be found without looking at them all.
 */
export class BoxIndex {
  private readonly buckets = new Map<number, number[]>();
  private readonly seen = new Map<number, number>();
  private search = 0;

  constructor(private readonly bucket = 128) {}

  add(id: number, box: Box): void {
    this.each(box, (key) => {
      const ids = this.buckets.get(key);
      if (ids) ids.push(id);
      else this.buckets.set(key, [id]);
    });
  }

  remove(id: number, box: Box): void {
    this.each(box, (key) => {
      const ids = this.buckets.get(key);
      const at = ids?.indexOf(id) ?? -1;
      if (at >= 0) ids!.splice(at, 1);
    });
  }

  /** The numbers of the boxes that may touch `box`, each once. */
  near(box: Box): number[] {
    // Asked for very often, so it builds nothing but its answer.
    const found: number[] = [];
    const search = ++this.search;
    const [i0, i1] = [Math.floor(box.x / this.bucket), Math.floor((box.x + box.width) / this.bucket)];
    const [j0, j1] = [Math.floor(box.y / this.bucket), Math.floor((box.y + box.height) / this.bucket)];
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const ids = this.buckets.get((i + 32768) * 65536 + (j + 32768));
        if (!ids) continue;
        for (const id of ids) {
          if (this.seen.get(id) === search) continue;
          this.seen.set(id, search);
          found.push(id);
        }
      }
    }
    return found;
  }

  /** Calls `visit` with the key of every bucket `box` touches. */
  private each(box: Box, visit: (key: number) => void): void {
    const [i0, i1] = [Math.floor(box.x / this.bucket), Math.floor((box.x + box.width) / this.bucket)];
    const [j0, j1] = [Math.floor(box.y / this.bucket), Math.floor((box.y + box.height) / this.bucket)];
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) visit((i + 32768) * 65536 + (j + 32768));
  }
}

/** Moves everything so the content's top-left corner is at (0, 0), and measures the scene round it. */
export function normalise<C extends LayoutCard, L extends LayoutLine, A>(
  areas: PlacedArea<A>[],
  cards: PlacedCard<C>[],
  lines: RoutedLine<L>[],
): Scene<C, L, A> {
  const boxes = [
    ...areas,
    ...cards.map((c) => ({ x: c.x, y: c.y, width: c.card.width, height: c.card.height })),
    ...lines.flatMap((l) =>
      LABELS.flatMap(([name]) => {
        const [at, size] = [l[name], l.line[name]];
        return at && size ? [{ ...at, width: size.width, height: size.height }] : [];
      }),
    ),
  ];
  const xs = [...boxes.flatMap((b) => [b.x, b.x + b.width]), ...lines.flatMap((l) => l.points.map((p) => p.x))];
  const ys = [...boxes.flatMap((b) => [b.y, b.y + b.height]), ...lines.flatMap((l) => l.points.map((p) => p.y))];
  if (xs.length === 0) return { width: 0, height: 0, areas: [], cards: [], lines: [] };
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const move = (p: Point): Point => ({ x: p.x - minX, y: p.y - minY });
  return {
    width: Math.max(...xs) - minX,
    height: Math.max(...ys) - minY,
    areas: areas.map((a) => ({ ...a, ...move(a) })),
    cards: cards.map((c) => ({ card: c.card, ...move(c) })),
    lines: lines.map((l) => ({
      line: l.line,
      points: l.points.map(move),
      ...Object.fromEntries(LABELS.flatMap(([name]) => (l[name] ? [[name, move(l[name])]] : []))),
    })),
  };
}
