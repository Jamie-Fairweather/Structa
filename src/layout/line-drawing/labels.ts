/**
 * Placing lines' labels once every line is routed: each count beside its
 * own end, just past the mark there, and each line's label on the line
 * itself, near its middle. No label overlaps a card, another label or a
 * mark at a line's end, and a count never overlaps its own line; labels keep
 * off other lines where they can.
 */
import type { Box, Point, Size } from "../../geometry";
import { BoxIndex, grown, overlaps, segmentBox } from "../geometry";
import type { EndLabelSize, LayoutLine, MarkSize, Room } from "../model";
import { COUNT_OFFSET, COUNT_SLIDE, END_RUN, LABEL_MARGIN, PILL_GAP } from "../spacing";
import type { End } from "./ends";

/** Where each of a line's labels goes: the top-left corner of its box. */
export interface LabelsAt {
  readonly label?: Point;
  readonly fromLabel?: Point;
  readonly toLabel?: Point;
}

/**
 * Every label placed; or the room to make for labels with nowhere to go; or,
 * when room can't help, nothing. Either of those last two notes whether, it
 * being found without `fit`, a line's label found no spot, so that with
 * `fit` it might have found one (see `bestPill`): `finer`.
 */
export type Labelled =
  | { readonly kind: "placed"; readonly at: readonly LabelsAt[] }
  | { readonly kind: "room"; readonly rooms: readonly Room[]; readonly finer?: boolean }
  | { readonly kind: "failed"; readonly why: string; readonly finer?: boolean };

/** How much worse a spot is for each other line it covers. */
const COVERS_LINE = 30;

/** How far apart spots along its route a line's label is tried, when none a few px apart is clear (see `bestPill`). */
const FINE_STEP = 0.5;

/** How much less than LABEL_MARGIN a label tried FINE_STEP apart keeps clear by, so that it may stand just LABEL_MARGIN off: boxes that touch overlap. */
const TOUCHING = 0.01;

/** How much further than its first spot, along its run, a count is tried, so it stays beside its end. */
const COUNT_SLIDES = [0, COUNT_SLIDE / 2, COUNT_SLIDE] as const;

/**
 * Places the labels of `lines`, routed along `routes`, among `cards`. Counts
 * go first, each where `showsCount` says it's drawn, as they have only a
 * few spots each; then lines' labels. A label with no spot clear asks for
 * room: a count, room along its end's first run; a line's label, room
 * where its route could hold it, or for a loop, room past the loop. When
 * `apart`, as in a flowchart, lines' labels keep PILL_GAP apart, and two
 * that can't ask for room between them. With `fit`, as when the layout
 * repairs a picture (see `layout()`), a line's label is looked for more
 * finely before it asks for room (see `bestPill`).
 */
export function placeLabels(
  cards: readonly Box[],
  lines: readonly LayoutLine[],
  routes: readonly (readonly Point[])[],
  showsCount: (i: number, end: End) => boolean,
  apart = false,
  fit = false,
): Labelled {
  const space = new Space(cards, lines, routes, apart, fit);
  const at: { label?: Point; fromLabel?: Point; toLabel?: Point }[] = lines.map(() => ({}));
  const rooms: Room[] = [];
  let finer = false;
  for (const [i, line] of lines.entries()) {
    for (const end of ["from", "to"] as const) {
      const size = line[`${end}Label`];
      if (!size || !showsCount(i, end)) continue;
      const box = space.bestCount(i, end, size);
      if (!box) {
        rooms.push(roomForCount(routes[i]!, end, size));
        continue;
      }
      space.place(box);
      at[i]![`${end}Label`] = { x: box.x, y: box.y };
    }
  }
  for (const [i, line] of lines.entries()) {
    if (!line.label) continue;
    const box = space.bestPill(i, line.label);
    if (box) {
      // Lines' labels that should keep apart and can't ask for room between them.
      for (const near of space.crowding(box)) rooms.push(roomBetween(near, box));
      space.place(box, true);
      at[i]!.label = { x: box.x, y: box.y };
      continue;
    }
    finer ||= !fit;
    const room = line.from === line.to ? roomForLoop(routes[i]!, line.label) : roomFor(routes[i]!, line.label, cards);
    if (!room) return { kind: "failed", why: `no room for ${line.path}.label`, ...(finer ? { finer } : {}) };
    rooms.push(room);
  }
  return rooms.length > 0 ? { kind: "room", rooms, ...(finer ? { finer } : {}) } : { kind: "placed", at };
}

/** What labels must keep clear of, or off: cards, marks, labels already placed, and every line's runs. */
class Space {
  private readonly cardIndex = new BoxIndex(256);
  private readonly marks: Box[] = [];
  private readonly markIndex = new BoxIndex(64);
  private readonly runs: { box: Box; line: number }[] = [];
  private readonly runIndex = new BoxIndex(128);
  private readonly labels: Box[] = [];
  private readonly labelIndex = new BoxIndex(64);
  /** The lines' own labels placed, not counts, kept PILL_GAP apart where they can be. */
  private readonly pills: Box[] = [];

  constructor(
    private readonly cards: readonly Box[],
    lines: readonly LayoutLine[],
    private readonly routes: readonly (readonly Point[])[],
    /** Whether lines' labels keep PILL_GAP apart where they can. */
    private readonly apart: boolean,
    /** Whether a line's label is looked for more finely, when it finds no spot at first (see `bestPill`). */
    private readonly fit: boolean,
  ) {
    cards.forEach((box, k) => this.cardIndex.add(k, box));
    lines.forEach((line, i) => {
      const route = routes[i]!;
      for (const end of ["from", "to"] as const) {
        const mark = line.endMarks?.[end];
        if (!mark) continue;
        const box = markBox(route, end, mark);
        this.markIndex.add(this.marks.length, box);
        this.marks.push(box);
      }
      for (let k = 1; k < route.length; k++) {
        const box = segmentBox(route[k - 1]!, route[k]!);
        this.runIndex.add(this.runs.length, box);
        this.runs.push({ box, line: i });
      }
    });
  }

  place(box: Box, pill = false): void {
    this.labelIndex.add(this.labels.length, box);
    this.labels.push(box);
    if (pill) this.pills.push(box);
  }

  /** The lines' labels placed that `box` comes nearer than PILL_GAP to, when they should keep apart. */
  crowding(box: Box): Box[] {
    if (!this.apart) return [];
    const room = grown(box, PILL_GAP);
    return this.pills.filter((pill) => overlaps(room, pill));
  }

  /** Whether `box` is clear of every card, mark and label placed. */
  private clear(box: Box): boolean {
    return (
      this.cardIndex.near(box).every((k) => !overlaps(box, this.cards[k]!)) &&
      this.markIndex.near(box).every((k) => !overlaps(box, this.marks[k]!)) &&
      this.labelIndex.near(box).every((k) => !overlaps(box, this.labels[k]!))
    );
  }

  /** How many runs of lines other than line `i` `box` covers, and whether it covers one of line `i`'s own. */
  private covers(box: Box, i: number): { others: number; own: boolean } {
    let others = 0;
    let own = false;
    for (const k of this.runIndex.near(box)) {
      const run = this.runs[k]!;
      if (!overlaps(box, run.box)) continue;
      if (run.line === i) own = true;
      else others++;
    }
    return { others, own };
  }

  /**
   * The best spot for line `i`'s count at `end`, or none clear: beside the
   * run out of its card, past the mark there and a little off the line, on
   * the side the line doesn't turn to, if it can, and as near the card as
   * it can.
   */
  bestCount(i: number, end: End, size: EndLabelSize): Box | undefined {
    const route = this.routes[i]!;
    const { tip, out, turn } = endRun(route, end);
    const across = { x: -out.y, y: out.x };
    const preferred = turn !== undefined && turn.x * across.x + turn.y * across.y > 0 ? -1 : 1;
    const [alongSize, acrossSize] = out.x !== 0 ? [size.width, size.height] : [size.height, size.width];
    let best: { box: Box; score: number } | undefined;
    for (const [slide, extra] of COUNT_SLIDES.entries()) {
      for (const side of [preferred, -preferred]) {
        const near = COUNT_OFFSET.card + size.clear + extra;
        const a = along(tip, out, across, near, side * COUNT_OFFSET.line);
        const b = along(tip, out, across, near + alongSize, side * (COUNT_OFFSET.line + acrossSize));
        const box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
        if (!this.clear(box)) continue;
        const { others, own } = this.covers(box, i);
        if (own) continue;
        const score = slide + (side === preferred ? 0 : 0.5) + COVERS_LINE * others;
        if (!best || score < best.score) best = { box, score };
      }
    }
    return best?.box;
  }

  /**
   * The best spot for line `i`'s label, or none clear: centred on its route,
   * LABEL_MARGIN clear of every card, PILL_GAP from other lines' labels
   * when it should be and can, and as near the route's middle, and
   * covering as few other lines, as it can. Spots are tried a few px apart,
   * and, with `fit`, when none of those is clear, FINE_STEP apart, the
   * label then allowed to stand just LABEL_MARGIN from what it keeps clear
   * of: packing leaves a label between two cards just the room it needs,
   * its margins and all (see `labelGaps`), which spots a few px apart may
   * miss.
   */
  bestPill(i: number, size: Size): Box | undefined {
    const route = this.routes[i]!;
    const lengths = route.slice(1).map((p, k) => Math.abs(p.x - route[k]!.x) + Math.abs(p.y - route[k]!.y));
    const total = lengths.reduce((sum, l) => sum + l, 0);
    const found = this.pillAlong(i, size, route, lengths, total, Math.max(4, total / 200), LABEL_MARGIN);
    return found ?? (this.fit ? this.pillAlong(i, size, route, lengths, total, FINE_STEP, LABEL_MARGIN - TOUCHING) : undefined);
  }

  /**
   * The best spot for line `i`'s label, as `bestPill` finds it, trying
   * spots `step` apart along its route, and each run's middle, and keeping
   * it `margin` clear of cards, marks and labels.
   */
  private pillAlong(i: number, size: Size, route: readonly Point[], lengths: readonly number[], total: number, step: number, margin: number): Box | undefined {
    let best: { box: Box; score: number; apart: boolean } | undefined;
    let before = 0;
    lengths.forEach((length, k) => {
      const [p, q] = [route[k]!, route[k + 1]!];
      const ts = [length / 2];
      for (let t = 0; t <= length; t += step) ts.push(t);
      for (const t of ts) {
        const f = length === 0 ? 0 : t / length;
        const centre = { x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f };
        const box = { x: centre.x - size.width / 2, y: centre.y - size.height / 2, width: size.width, height: size.height };
        if (!this.clear(grown(box, margin))) continue;
        const score = Math.abs(before + t - total / 2) / 16 + COVERS_LINE * this.covers(box, i).others;
        const apart = this.crowding(box).length === 0;
        if (!best || (apart && !best.apart) || (apart === best.apart && score < best.score)) best = { box, score, apart };
      }
      before += length;
    });
    return best?.box;
  }
}

/**
 * A route's end at `end`: the point on its card, the way out of the card
 * along its first run, and the way its next run goes, when it turns.
 */
function endRun(route: readonly Point[], end: End): { tip: Point; out: Point; turn?: Point } {
  const points = end === "from" ? route : [...route].reverse();
  const distinct = points.filter((p, k) => k === 0 || p.x !== points[k - 1]!.x || p.y !== points[k - 1]!.y);
  const tip = distinct[0]!;
  const out = unit(tip, distinct[1] ?? { x: tip.x, y: tip.y - 1 });
  const turn = distinct[2] ? unit(distinct[1]!, distinct[2]) : undefined;
  return { tip, out, ...(turn ? { turn } : {}) };
}

/** The point `a` along `out` from `tip` and `b` along `across`. */
function along(tip: Point, out: Point, across: Point, a: number, b: number): Point {
  return { x: tip.x + out.x * a + across.x * b, y: tip.y + out.y * a + across.y * b };
}

function unit(a: Point, b: Point): Point {
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
}

/** The box a mark at a route's `end` fills: along its first run from the card, as wide across as the mark. */
function markBox(route: readonly Point[], end: End, mark: MarkSize): Box {
  const { tip, out } = endRun(route, end);
  const across = { x: -out.y, y: out.x };
  const a = along(tip, out, across, 0, -mark.width / 2);
  const b = along(tip, out, across, mark.length, mark.width / 2);
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
}

/**
 * Where to make room between two labels nearer than PILL_GAP: the way they
 * lie furthest apart, at the start of the later of them, enough to bring
 * them PILL_GAP apart once what's past it moves on.
 */
function roomBetween(a: Box, b: Box): Room {
  const apart = { x: Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width)), y: Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height)) };
  const axis = apart.x > apart.y ? "x" : "y";
  return { axis, at: Math.max(a[axis], b[axis]), size: PILL_GAP - apart[axis] + LABEL_MARGIN };
}

/**
 * Where to make room for a count of `size` at a route's `end` that has
 * nowhere to go: a band across the end's first run, just past its card,
 * that lengthens the run by the count and its offsets. Everything past the
 * card along the run moves on: going right or down, what starts past the
 * card's side; going left or up, the card itself and what starts after it.
 */
function roomForCount(route: readonly Point[], end: End, size: EndLabelSize): Room {
  const { tip, out } = endRun(route, end);
  const axis = out.x !== 0 ? "x" : "y";
  const along = axis === "x" ? size.width : size.height;
  return { axis, at: out[axis] > 0 ? tip[axis] + 1 : tip[axis], size: COUNT_OFFSET.card + size.clear + along + 2 * LABEL_MARGIN };
}

/**
 * Where to make room for a label of `size` that has nowhere to go on
 * `route`: a band across the picture where the route's longest run can
 * hold it once the band opens. Along a level run, the band runs up and
 * down the picture, at a place along the run where no card beside it
 * reaches; along an upright run, across the picture. Places nearest each
 * run's middle, and at least END_RUN from its ends, come first.
 *
 * When no run has such a place, every run is squeezed between cards beside
 * it: then the longest run that's long enough for the label gets a band
 * along it instead, widening the gap it runs in by the label's size across
 * it. None when no run is long enough even for that.
 */
function roomFor(route: readonly Point[], size: Size, cards: readonly Box[]): Room | undefined {
  const runs = route
    .slice(1)
    .map((b, k) => [route[k]!, b] as const)
    .map(([a, b]) => ({ a, b, length: Math.abs(b.x - a.x) + Math.abs(b.y - a.y) }))
    .sort((r, s) => s.length - r.length);
  const across = runs.map(({ a, b }) => bandAcross(a, b, size, cards)).find((room) => room !== undefined);
  if (across) return across;
  const along = runs.find(({ a, b, length }) => length >= (a.y === b.y ? size.width : size.height) + 2 * END_RUN);
  if (!along) return undefined;
  const level = along.a.y === along.b.y;
  return { axis: level ? "y" : "x", at: level ? along.a.y : along.a.x, size: (level ? size.height : size.width) + 4 * LABEL_MARGIN };
}

/**
 * Where to make room for the label of a loop, `route`, that has nowhere to
 * go: a band along the loop's middle run, the one along its card's side,
 * as wide as the label reaches past the run. Everything past the run moves
 * on: past the card's right or bottom, what's beyond the loop; before its
 * left or top, the card itself and what's after it.
 */
function roomForLoop(route: readonly Point[], size: Size): Room {
  const [a, b] = [route[1]!, route[2]!];
  const level = a.y === b.y;
  return { axis: level ? "y" : "x", at: level ? a.y : a.x, size: (level ? size.height : size.width) / 2 + 2 * LABEL_MARGIN };
}

/** A band across the run from `a` to `b`, where it could hold a label of `size` once the band opens; none when cards beside it reach every place. */
function bandAcross(a: Point, b: Point, size: Size, cards: readonly Box[]): Room | undefined {
  const level = a.y === b.y;
  const [lo, hi] = level ? [Math.min(a.x, b.x), Math.max(a.x, b.x)] : [Math.min(a.y, b.y), Math.max(a.y, b.y)];
  const fixed = level ? a.y : a.x;
  const half = (level ? size.height : size.width) / 2 + 2 * LABEL_MARGIN;
  const beside = cards.filter((box) => (level ? box.y < fixed + half && box.y + box.height > fixed - half : box.x < fixed + half && box.x + box.width > fixed - half));
  const reached = (t: number) =>
    beside.some((box) =>
      level ? box.x - 2 * LABEL_MARGIN <= t && t <= box.x + box.width + 2 * LABEL_MARGIN : box.y - 2 * LABEL_MARGIN <= t && t <= box.y + box.height + 2 * LABEL_MARGIN,
    );
  const middle = (lo + hi) / 2;
  for (let d = 0; d <= (hi - lo) / 2; d += 4) {
    for (const t of [middle - d, middle + d]) {
      if (t < lo + END_RUN || t > hi - END_RUN || reached(t)) continue;
      return { axis: level ? "x" : "y", at: t, size: (level ? size.width : size.height) + 4 * LABEL_MARGIN };
    }
  }
  return undefined;
}
