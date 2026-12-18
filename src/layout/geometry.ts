/**
 * Geometry every layout stage shares: boxes that touch or hold one another,
 * the room lines keep out of round an area's name, and moving a scene so its
 * content's top-left corner is at (0, 0).
 */
import type { Box, Point } from "../geometry";
import { LABELS, type LayoutArea, type LayoutCard, type LayoutLine, type PlacedArea, type PlacedCard, type RoutedLine, type Scene } from "./model";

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
