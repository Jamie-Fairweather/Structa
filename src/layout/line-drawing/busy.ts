/**
 * Busy gaps: where more lines run side by side between two cards than the
 * gap packing left holds comfortably. Packing can't know which lines will
 * run where, so once every line is drawn, each gap between two cards side by
 * side, or one above the other, is checked: the lines that run along it,
 * and the labels on them, each need room across it. A gap short of that
 * asks for room, and the lines are drawn again with the cards moved apart.
 */
import type { Box, Point, Size } from "../../geometry";
import type { Room } from "../model";
import { CARD_CLEARANCE, LABEL_MARGIN } from "../spacing";

/** How far apart lines running side by side through a gap are kept, at least, when there's room. */
export const LANE = 16;

/** How long a run must go along a gap to count as running through it, rather than just across. */
const ALONG = 16;

/** A gap between two cards: across it from `from` to `to`, and along it from `start` to `end`. */
export interface Gap {
  readonly from: number;
  readonly to: number;
  readonly start: number;
  readonly end: number;
}

/**
 * The room to make so that every busy gap among `cards` holds the lines
 * routed through it, and their labels: `shorts`, the gaps already known to
 * be too narrow for their lanes, and every gap with a label in it that's
 * too narrow for the label and the lanes beside it. One room for each run
 * of overlapping gaps across the picture, as wide as the shortest of them
 * needs. None when no gap is busy.
 */
export function busyGaps(cards: readonly Box[], routes: readonly (readonly Point[])[], labels: readonly (Box | undefined)[], shorts: readonly Short[]): Room[] {
  return (["x", "y"] as const).flatMap((axis) =>
    merged(axis, [...shorts.filter((short) => short.axis === axis), ...gapsAcross(cards, axis).flatMap((gap) => shortOf(gap, axis, routes, labels))]),
  );
}

/**
 * Every gap between two cards side by side along `axis`: from one card's
 * far side to the near side of the other, where they overlap along the
 * other axis, with no other card in between.
 */
export function gapsAcross(cards: readonly Box[], axis: "x" | "y"): Gap[] {
  const across = (b: Box) => (axis === "x" ? { lo: b.x, hi: b.x + b.width } : { lo: b.y, hi: b.y + b.height });
  const along = (b: Box) => (axis === "x" ? { lo: b.y, hi: b.y + b.height } : { lo: b.x, hi: b.x + b.width });
  const gaps: Gap[] = [];
  cards.forEach((a, i) => {
    // Only cards past this one, beside it along the other axis, can make a gap with it or stand in one.
    const beside = cards
      .map((_, k) => k)
      .filter((k) => k !== i && along(cards[k]!).lo < along(a).hi && along(cards[k]!).hi > along(a).lo && across(cards[k]!).lo > across(a).hi);
    for (const j of beside) {
      const b = cards[j]!;
      const start = Math.max(along(a).lo, along(b).lo);
      const end = Math.min(along(a).hi, along(b).hi);
      const [from, to] = [across(a).hi, across(b).lo];
      const between = beside.some((k) => k !== j && across(cards[k]!).lo < to && along(cards[k]!).lo < end && along(cards[k]!).hi > start);
      if (!between) gaps.push({ from, to, start, end });
    }
  });
  return gaps;
}

/** A busy gap across `axis`, and how much wider it needs to be. */
export interface Short {
  readonly axis: "x" | "y";
  readonly gap: Gap;
  readonly size: number;
}

/**
 * How much wider a gap needs to be, if it's busy: each lane that lines run
 * along it in takes a LANE, a lane with a line's label in the gap takes the
 * label's size across the gap with its margins instead, and the outermost
 * lanes keep CARD_CLEARANCE more from the cards. Lines that share a lane,
 * such as those into one triangle, count once.
 */
function shortOf(gap: Gap, axis: "x" | "y", routes: readonly (readonly Point[])[], labels: readonly (Box | undefined)[]): Short[] {
  const lanes = new Map<number, number>();
  let labelled = false;
  routes.forEach((route, i) => {
    const label = labels[i];
    const inside = label !== undefined && inGap(label, gap, axis);
    const size = inside ? sizeAcross(label, axis) + 2 * LABEL_MARGIN : LANE;
    labelled ||= inside;
    for (const at of lanesAlong(route, gap, axis)) lanes.set(at, Math.max(lanes.get(at) ?? 0, size));
  });
  const needed = 2 * CARD_CLEARANCE + [...lanes.values()].reduce((sum, size) => sum + size, 0);
  const has = gap.to - gap.from;
  return !labelled || lanes.size < 2 || needed <= has ? [] : [{ axis, gap, size: needed - has }];
}

/** Where across a gap a route runs along it, inside it, for at least ALONG. */
function lanesAlong(route: readonly Point[], gap: Gap, axis: "x" | "y"): number[] {
  const found: number[] = [];
  for (let k = 1; k < route.length; k++) {
    const [a, b] = [route[k - 1]!, route[k]!];
    // Along a gap across x, a run is upright: its x fixed, its y changing.
    const [fixedA, fixedB, lo, hi] = axis === "x" ? [a.x, b.x, Math.min(a.y, b.y), Math.max(a.y, b.y)] : [a.y, b.y, Math.min(a.x, b.x), Math.max(a.x, b.x)];
    if (fixedA !== fixedB || fixedA <= gap.from || fixedA >= gap.to) continue;
    if (Math.min(hi, gap.end) - Math.max(lo, gap.start) >= ALONG) found.push(fixedA);
  }
  return found;
}

/** Whether a label's middle is in a gap. */
function inGap(label: Box, gap: Gap, axis: "x" | "y"): boolean {
  const [across, along] = axis === "x" ? [label.x + label.width / 2, label.y + label.height / 2] : [label.y + label.height / 2, label.x + label.width / 2];
  return across > gap.from && across < gap.to && along > gap.start && along < gap.end;
}

function sizeAcross(size: Size, axis: "x" | "y"): number {
  return axis === "x" ? size.width : size.height;
}

/**
 * The room to make along one axis for its busy gaps: gaps that overlap
 * across the picture get one room, at the earliest far side among them and
 * as wide as the shortest gap needs, since room made twice over for one
 * stretch would open it twice as wide.
 */
function merged(axis: "x" | "y", shorts: readonly Short[]): Room[] {
  const sorted = [...shorts].sort((a, b) => a.gap.from - b.gap.from || a.gap.to - b.gap.to);
  const groups: { from: number; to: number; at: number; size: number }[] = [];
  for (const { gap, size } of sorted) {
    const last = groups.at(-1);
    if (last && gap.from < last.to) Object.assign(last, { to: Math.max(last.to, gap.to), at: Math.min(last.at, gap.to), size: Math.max(last.size, size) });
    else groups.push({ from: gap.from, to: gap.to, at: gap.to, size });
  }
  return groups.map(({ at, size }) => ({ axis, at, size }));
}
