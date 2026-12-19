/**
 * A flowchart's decision loops: a line runs out of a decision, through one
 * step or more, and a line comes back into it against the flow. Such a loop
 * reads cleanly when the line back meets the decision at a corner across
 * the flow, not where the flow comes in or goes on; when the lines along
 * the loop never cross the line back; and when the line out's label and the
 * line back's keep PILL_GAP apart. Line drawing draws loops that way when
 * it can (see `line-drawing/index.ts`), and the compact layout prefers a
 * picture whose loops all read cleanly (see `compact.ts`).
 */
import type { Box, Point } from "../geometry";
import { overlaps, grown } from "./geometry";
import { offOutline, pointed } from "./line-drawing/outlines";
import type { LayoutCard, LayoutLine, PlacedCard, Scene } from "./model";
import type { ReadingOrder } from "./reading-order";
import { PILL_GAP } from "./spacing";

/** One decision loop, its lines by their index. */
export interface DecisionLoop {
  /** The line coming back into the decision, against the flow. */
  readonly back: number;
  /** The lines along the flow round the loop, from the decision out to the card the line back leaves. */
  readonly along: readonly number[];
  /** Those of them that leave the decision: the lines out. */
  readonly out: readonly number[];
}

/**
 * Every decision loop among `lines`: each line `order` marks as running
 * back against the flow into a card whose outline doesn't fill its box,
 * such as a diamond, with the lines along the flow on the way round from
 * that card to the one the line back leaves. A note's connector is no part
 * of a loop.
 */
export function decisionLoops(cards: readonly PlacedCard<LayoutCard>[], lines: readonly LayoutLine[], order: ReadingOrder): DecisionLoop[] {
  const { back } = order;
  if (!back) return [];
  const forward = lines.flatMap((line, k) => (back[k] || line.from === line.to || cards[line.from]!.card.note || cards[line.to]!.card.note ? [] : [k]));
  /** The cards reached from `start` along `forward` lines, run their way or, `against`, the other way, never through `avoid`. */
  const reached = (start: number, against: boolean, avoid: number) => {
    const seen = new Set([start]);
    const todo = [start];
    while (todo.length > 0) {
      const card = todo.pop()!;
      for (const k of forward) {
        const [a, b] = against ? [lines[k]!.to, lines[k]!.from] : [lines[k]!.from, lines[k]!.to];
        if (a === card && b !== avoid && !seen.has(b)) {
          seen.add(b);
          todo.push(b);
        }
      }
    }
    return seen;
  };
  return lines.flatMap((line, b): DecisionLoop[] => {
    if (!back[b] || !pointed(cards[line.to]!.card)) return [];
    const [decision, last] = [line.to, line.from];
    // The cards round the loop: those the decision leads on to that lead on to the card the line back leaves.
    const after = reached(decision, false, -1);
    const before = reached(last, true, decision);
    const round = new Set([...before].filter((card) => after.has(card) && card !== decision));
    const along = forward.filter((k) => (lines[k]!.from === decision || round.has(lines[k]!.from)) && round.has(lines[k]!.to));
    return [{ back: b, along, out: along.filter((k) => lines[k]!.from === decision) }];
  });
}

/**
 * How many of `loops` read badly in `scene`: the line back meets its
 * decision off the corners across the flow, a line along the loop crosses
 * it, or a line out's label comes nearer the line back's than PILL_GAP.
 */
export function badLoops(scene: Scene<LayoutCard, LayoutLine, unknown>, loops: readonly DecisionLoop[], order: ReadingOrder): number {
  return loops.filter((loop) => !readsCleanly(scene, loop, order)).length;
}

function readsCleanly(scene: Scene<LayoutCard, LayoutLine, unknown>, { back, along, out }: DecisionLoop, order: ReadingOrder): boolean {
  const { line, points } = scene.lines[back]!;
  if (!atCornerAcross(scene.cards[line.to]!, points.at(-1)!, order)) return false;
  if (along.some((k) => crosses(scene.lines[k]!.points, points))) return false;
  const label = pillOf(scene, back);
  return !label || out.every((k) => {
    const other = pillOf(scene, k);
    return !other || !overlaps(grown(other, PILL_GAP - 1e-6), label);
  });
}

/** Whether a route that ends at `end`, on a card's box, meets it at a corner across the flow: where its outline comes out furthest on that side. */
function atCornerAcross({ card, x, y }: PlacedCard<LayoutCard>, end: Point, order: ReadingOrder): boolean {
  const sides = order.direction === "down" ? (["left", "right"] as const) : (["top", "bottom"] as const);
  const on = { left: Math.abs(end.x - x), right: Math.abs(end.x - x - card.width), top: Math.abs(end.y - y), bottom: Math.abs(end.y - y - card.height) };
  return sides.some((side) => on[side] < 0.5 && offOutline(card, side, side === "left" || side === "right" ? end.y - y : end.x - x) < 0.5);
}

/** The box of line `k`'s label, when it has one. */
function pillOf(scene: Scene<LayoutCard, LayoutLine, unknown>, k: number): Box | undefined {
  const { line, label } = scene.lines[k]!;
  return line.label && label ? { ...label, ...line.label } : undefined;
}

/** Whether two routes cross: a level run of one through an upright run of the other, inside both. */
function crosses(a: readonly Point[], b: readonly Point[]): boolean {
  const runs = (route: readonly Point[]) => route.slice(1).map((q, k) => ({ p: route[k]!, q }));
  const through = (h: { p: Point; q: Point }, v: { p: Point; q: Point }) =>
    h.p.y === h.q.y &&
    v.p.x === v.q.x &&
    v.p.x > Math.min(h.p.x, h.q.x) &&
    v.p.x < Math.max(h.p.x, h.q.x) &&
    h.p.y > Math.min(v.p.y, v.q.y) &&
    h.p.y < Math.max(v.p.y, v.q.y);
  return runs(a).some((r) => runs(b).some((s) => through(r, s) || through(s, r)));
}
