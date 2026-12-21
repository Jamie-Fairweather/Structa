/**
 * The hard rules a picture must keep, as far as layout can check them on a
 * scene: no two cards overlap, no line's label or count overlaps a card or
 * another label, and no line runs through a card it doesn't join. ELK's
 * picture breaks them now and then, such as with several labelled links
 * from one table to itself, and so may the compact layout's: then
 * `layout()` has a second go (see `layout()`).
 */
import type { Box } from "../geometry";
import { boxOf } from "./geometry";
import { LABELS, type LayoutCard, type LayoutLine, type PlacedCard, type Scene } from "./model";

/** How far two boxes must reach into each other, or a line into a card, to count as overlapping: more than rounding. */
const ROUNDING = 0.5;

/** Whether two boxes reach into each other by more than ROUNDING both ways. */
function into(a: Box, b: Box): boolean {
  return a.x + ROUNDING < b.x + b.width && b.x + ROUNDING < a.x + a.width && a.y + ROUNDING < b.y + b.height && b.y + ROUNDING < a.y + a.height;
}

/** Whether two boxes overlap at all, both ways: touching edges don't count. */
function touching(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** Whether no two cards of a scene overlap. */
export function cardsApart(scene: Scene<LayoutCard, unknown, unknown>): boolean {
  const cards = scene.cards.map(boxOf);
  return !cards.some((a, i) => cards.some((b, j) => j > i && into(a, b)));
}

/** Whether a scene keeps those hard rules. */
export function keepsRules(scene: Scene<LayoutCard, LayoutLine, unknown>): boolean {
  if (!cardsApart(scene)) return false;
  const cards = scene.cards.map(boxOf);
  // A count is measured by its text, inside its padding, as it's drawn, and overlaps by any amount: its padded box may touch another's where their texts don't.
  const labels = scene.lines.flatMap((routed) =>
    LABELS.flatMap(([name]) => {
      const [at, size] = [routed[name], routed.line[name]];
      if (!at || !size) return [];
      const inset = "inset" in size ? size.inset : undefined;
      if (!inset) return [{ box: { x: at.x, y: at.y, width: size.width, height: size.height }, count: false }];
      return [{ box: { x: at.x + inset.x, y: at.y + inset.y, width: size.width - 2 * inset.x, height: size.height - 2 * inset.y }, count: true }];
    }),
  );
  const meet = (a: (typeof labels)[number], b: Box, count = false) => (a.count || count ? touching(a.box, b) : into(a.box, b));
  if (labels.some((label, i) => cards.some((card) => meet(label, card)) || labels.some((other, j) => j > i && meet(label, other.box, other.count)))) return false;
  const bodies = scene.cards.map(bodyOf);
  return scene.lines.every(({ line, points }) =>
    points.every((p, k) => {
      if (k === 0) return true;
      const q = points[k - 1]!;
      const run = { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), width: Math.abs(p.x - q.x), height: Math.abs(p.y - q.y) };
      return bodies.every((body, c) => c === line.from || c === line.to || !body.some((box) => into(run, box)));
    }),
  );
}

/**
 * Where a line mustn't run on a card: its box, or a rounded outline's box
 * as the two boxes, one wide and one tall, that miss its corners. A card
 * whose outline is a polygon, such as a diamond, may have a line cross a
 * corner of its box, so it isn't checked.
 */
function bodyOf(placed: PlacedCard<LayoutCard>): Box[] {
  const { card, x, y } = placed;
  const { outline } = card;
  if (!outline) return [boxOf(placed)];
  if (outline.kind !== "rounded") return [];
  const box = { x: x + outline.x, y: y + outline.y, width: outline.width, height: outline.height };
  const r = Math.min(outline.radius, box.width / 2, box.height / 2);
  return [
    { x: box.x + r, y: box.y, width: box.width - 2 * r, height: box.height },
    { x: box.x, y: box.y + r, width: box.width, height: box.height - 2 * r },
  ];
}
