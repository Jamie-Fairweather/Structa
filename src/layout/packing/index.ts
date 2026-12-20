/**
 * The packing stage: moves the cards ELK placed closer together, each to a
 * free spot near the cards it's joined to, keeping the reading order. It
 * gives a few arrangements, cheapest first: one settled from ELK's, and
 * others settled from the fresh starts that cost least (see `fresh.ts`).
 *
 * To settle, each card in turn is tried at spots beside other cards: lined
 * up with one of its edges or its middle, or just past it, a gap away. It
 * moves to the spot that lowers the cost most (see `cost.ts`), if any does,
 * and sweeps over the cards go on until none moves. Crossings take longest
 * to weigh, so they're counted only for the CROSSING_CHECKS free spots that
 * cost least without them. Moving one card at a time can leave a gap no
 * single card fits, so then every card is squeezed up and left as far as it
 * can go (see `squeeze.ts`), and when that lowers the cost, the sweeps start
 * again from there. Bigger diagrams get less of all this (see EFFORT).
 *
 * A spot is free when it keeps the card a gap from every other card (see
 * `gaps.ts`), and keeps each line that holds the reading order running with
 * the flow, its later card a gap past its earlier one. Ties go to the spot
 * tried first, so the same cards always pack the same way. A table is also
 * tried level with each table it's joined to, the rows their line joins
 * side by side, so the line can run straight across.
 */
import type { Box } from "../../geometry";
import { BoxIndex } from "../geometry";
import type { Edge } from "../hints";
import type { Frame, LayoutLine, PlacedCard } from "../model";
import { alongFlow, type Ordered, type ReadingOrder } from "../reading-order";
import { CROSSING, PackingCost, PICTURE, type Bounds, type LinkEnds, type LinkRows, type Sizing, type Spot } from "./cost";
import { EdgeHints } from "./edges";
import { freshStarts, type Fresh } from "./fresh";
import { labelGaps, plainGap, type Gap } from "./gaps";
import { squeeze, type Rule } from "./squeeze";

export { makeRoom } from "./room";

/** The most sweeps over the cards, each time they settle. */
const MOST_SWEEPS = 30;

/**
 * How hard packing works, by how many cards there are, so that bigger
 * diagrams still pack quickly: up to `cards` cards, `fresh` fresh starts
 * settle, the ones that cost least, as well as ELK's arrangement; each
 * settles in at most `tries` spots tried; and crossings are `counted`.
 * Typical diagrams, up to about 60 cards, must lay out in under a second,
 * and the biggest allowed in under ten.
 */
const EFFORT = [
  { cards: 40, fresh: 3, tries: 3_000_000, counted: true },
  { cards: 150, fresh: 1, tries: 600_000, counted: true },
  { cards: Infinity, fresh: 0, tries: 3_000_000, counted: false },
] as const;
type Effort = (typeof EFFORT)[number];

/** The most times the cards are squeezed and settle again. */
const MOST_SQUEEZES = 4;

/**
 * With more cards than this, a card is only tried beside the cards it's
 * joined to and the ones nearest it, this many in all, so that big diagrams
 * still pack quickly.
 */
const MOST_ANCHORS = 80;

/** How many of the spots that cost least, before crossings, have their crossings counted. */
const CROSSING_CHECKS = 8;

/** How much lower a cost must be to count as lower, so rounding never moves a card. */
const LOWER = 1e-6;

/** How `pack` packs, each unless said otherwise (see `pack`). */
export interface PackOptions {
  readonly spread?: boolean;
  readonly reaching?: boolean;
  readonly sizing?: Sizing;
  readonly crossing?: number;
  readonly edges?: readonly (Edge | undefined)[];
  readonly settle?: boolean;
  readonly carry?: boolean;
}

/** One arrangement of the cards packing gives: where each card goes, and what that costs (see `cost.ts`). */
export interface Packing<C> {
  readonly cards: PlacedCard<C>[];
  readonly cost: number;
}

/**
 * A line as packing weighs it. Between blocks packed in place of cards,
 * such as areas' boxes, it says where in its block the card at each end
 * is, from the block's top-left corner, so the line is weighed from that
 * card: none at an end where it meets the whole box, or the box's `core`.
 */
export interface PackedLine extends LayoutLine {
  readonly inBlock?: { readonly from?: Box; readonly to?: Box };
}

/**
 * A few arrangements of the cards moved closer together, in the order
 * given, the one that costs least first: one settled from where ELK put
 * them, and others settled from the fresh starts that cost least (see
 * `fresh.ts`), as many as EFFORT allows. A fresh start places each card
 * after every card a kept line puts before it, so it keeps the reading
 * order; one that settles breaking it anyway is dropped. The picture never
 * grows up or left of where ELK's cards start, and its shape is weighed
 * with `frame` round it. With `spread`, the cards are first moved on along
 * the flow from where ELK put them, as little as keeps each its gap from
 * the others and the reading order (see `Packer.spread`): blocks packed in
 * place of cards, such as areas' boxes, are bigger or smaller than ELK
 * made them, so they may overlap where ELK put them. With `reaching`, such
 * blocks may reach before and past each other (see `Packer.spread`), as
 * area boxes may where placement hints need it. `sizing` says how the
 * picture's size and shape are weighed: as a whole picture's, unless said;
 * and `crossing` what each two lines that would cross cost, as px of gap
 * (see `cost.ts`). `edges` gives each card's placement hint, if it has one:
 * every arrangement keeps them all, its placed cards moved out to their
 * edges first wherever it starts from doesn't (see `edges.ts`), and may
 * grow up or left for that; with `carry`, the cards the lines kept in
 * order put past a card placed at the edge the flow starts or ends at move
 * out with it (see `EdgeHints.moveOut`). Without `settle`, the one
 * arrangement given is that start: ELK's arrangement, spread if asked,
 * with its placed cards at their edges.
 */
export function pack<C extends { readonly width: number; readonly height: number; readonly core?: Box; readonly outline?: Box }, L extends PackedLine>(
  cards: readonly PlacedCard<C>[],
  lines: readonly L[],
  order: ReadingOrder,
  frame: Frame,
  { spread = false, reaching = false, sizing = PICTURE, crossing = CROSSING, edges = [], settle = true, carry = false }: PackOptions = {},
): Packing<C>[] {
  if (cards.length < 2) return [{ cards: [...cards], cost: 0 }];
  const effort = EFFORT.find((e) => cards.length <= e.cards)!;
  const packer = new Packer(cards, lines, order, frame, effort, sizing, crossing, EdgeHints.of(edges, cards.map(({ card }) => card.outline)), reaching, carry);
  if (spread) packer.spread();
  packer.toEdges();
  const packings = [settle ? packer.packed() : packer.unsettled()];
  if (!settle) return packings.map(({ spots, cost }) => ({ cards: cards.map(({ card }, i) => ({ card, x: spots[i]!.x, y: spots[i]!.y })), cost }));
  const ranked = (effort.fresh > 0 ? freshStarts(packer.fresh()) : [])
    .map((spots) => ({ spots, cost: packer.costOf(spots) }))
    .sort((a, b) => a.cost - b.cost);
  for (const { spots } of ranked.slice(0, effort.fresh)) {
    packer.startFrom(spots);
    packer.toEdges();
    const packed = packer.packed();
    if (packer.keepsEveryOrder() && packer.keepsHints()) packings.push(packed);
  }
  return packings
    .sort((a, b) => a.cost - b.cost)
    .map(({ spots, cost }) => ({ cards: cards.map(({ card }, i) => ({ card, x: spots[i]!.x, y: spots[i]!.y })), cost }));
}

/** The cards as packing moves them, and everything it weighs them by. */
class Packer {
  readonly spots: Spot[];
  private cost: PackingCost;
  readonly links: (readonly [number, number])[];
  /** Where down its two tables each line between tables attaches, by its place in `links`. */
  private readonly rows: LinkRows;
  /** For each card, how far down it each table it's joined to would sit with their rows level: that table's row less its own. */
  private readonly levels: { readonly other: number; readonly by: number }[][];
  private readonly plain: Gap;
  private readonly gaps: Map<number, Gap>[];
  private readonly neighbours: Set<number>[];
  readonly rules: Rule[][];
  private index = new BoxIndex(256);
  /** Where the picture starts, left and top: no card moves further. Only moving placed cards out to their edges moves them (see `toEdges`). */
  left: number;
  top: number;
  private tries = 0;

  /** Where in its blocks each line in `links` meets them, for blocks packed in place of cards (see `PackedLine`). */
  private readonly ends: LinkEnds;

  constructor(
    cards: readonly PlacedCard<{ readonly width: number; readonly height: number; readonly core?: Box }>[],
    lines: readonly PackedLine[],
    private readonly order: ReadingOrder,
    private readonly frame: Frame,
    private readonly effort: Effort,
    private readonly sizing: Sizing,
    private readonly crossing: number,
    private readonly hints: EdgeHints | undefined,
    private readonly reaching: boolean,
    private readonly carry: boolean,
  ) {
    this.spots = cards.map(({ card, x, y }) => ({ x, y, width: card.width, height: card.height }));
    const joining = lines.filter((line) => line.from !== line.to);
    this.links = joining.map((line) => [line.from, line.to] as const);
    this.ends = joining.map(({ from, to, inBlock }) => {
      const ends = [inBlock?.from ?? cards[from]!.card.core, inBlock?.to ?? cards[to]!.card.core] as const;
      return ends[0] || ends[1] ? ends : undefined;
    });
    const middle = (span: { top: number; bottom: number }) => (span.top + span.bottom) / 2;
    this.rows = joining.map(({ ports }) => (ports ? ([middle(ports.from), middle(ports.to)] as const) : undefined));
    this.levels = this.spots.map(() => []);
    this.rows.forEach((rows, k) => {
      if (!rows) return;
      const [a, b] = this.links[k]!;
      // Each row from the top of its block, for a table packed inside one.
      const [from, to] = [rows[0] + (this.ends[k]?.[0]?.y ?? 0), rows[1] + (this.ends[k]?.[1]?.y ?? 0)];
      this.levels[a]!.push({ other: b, by: to - from });
      this.levels[b]!.push({ other: a, by: from - to });
    });
    this.cost = this.costAt(this.spots);
    this.plain = plainGap(lines);
    this.gaps = labelGaps(lines, cards.length, this.plain);
    this.neighbours = this.spots.map(() => new Set<number>());
    for (const [a, b] of this.links) {
      this.neighbours[a]!.add(b);
      this.neighbours[b]!.add(a);
    }
    this.rules = rulesOf(order, cards.length, (a, b) => this.gapOf(a, b), hints);
    this.spots.forEach((spot, i) => this.index.add(i, spot));
    this.left = Math.min(...this.spots.map((s) => s.x));
    this.top = Math.min(...this.spots.map((s) => s.y));
  }

  /**
   * Moves the placed cards out to their edges, where any hint doesn't hold,
   * keeping every gap and every line along the flow: first those at the
   * edges beside the flow, which may then sit too near each other, so
   * everything is spread along the flow (see `spread`); then those at the
   * edges the flow starts and ends at, moved apart across it where they're
   * too near each other; then those beside the flow again, should that have
   * moved a card past them.
   */
  toEdges(): void {
    const { hints, spots } = this;
    if (!hints || hints.holds(spots)) return;
    const gapOf = (a: number, b: number) => this.gapOf(a, b);
    const [along, across] = this.order.direction === "down" ? (["y", "x"] as const) : (["x", "y"] as const);
    if (hints.moveOut(spots, across, gapOf)) this.spread();
    if (hints.moveOut(spots, along, gapOf, this.carry ? this.rules : undefined)) hints.lineUp(spots, along, gapOf);
    hints.moveOut(spots, across, gapOf);
    this.left = Math.min(this.left, ...spots.map((s) => s.x));
    this.top = Math.min(this.top, ...spots.map((s) => s.y));
    this.restart();
  }

  /** Whether every placement hint holds where the cards are now. */
  keepsHints(): boolean {
    return !this.hints || this.hints.holds(this.spots);
  }

  /** The cards where they are, and what that costs. */
  unsettled(): { spots: { x: number; y: number }[]; cost: number } {
    return { spots: this.spots.map(({ x, y }) => ({ x, y })), cost: this.cost.total };
  }

  /** Settles the cards from where they are, squeezing them as often as that helps: where they end up, and what that costs. */
  packed(): { spots: { x: number; y: number }[]; cost: number } {
    this.settle();
    for (let round = 0; round < MOST_SQUEEZES && this.squeezed(); round++);
    return { spots: this.spots.map(({ x, y }) => ({ x, y })), cost: this.cost.total };
  }

  /** What a fresh start is laid out from: the cards as they are now. */
  fresh(): Fresh {
    const { spots, links, rules, left, top } = this;
    return { spots, links, rules, left, top, direction: this.order.direction, gapOf: (a, b) => this.gapOf(a, b) };
  }

  /** What the cards would cost at `spots`. */
  costOf(spots: readonly Spot[]): number {
    return this.costAt(spots).total;
  }

  private costAt(spots: readonly Spot[]): PackingCost {
    return new PackingCost(spots, this.links, this.frame, this.effort.counted, this.rows, this.ends, this.sizing, this.crossing);
  }

  /** Moves every card to `spots`, to settle from there. */
  startFrom(spots: readonly { x: number; y: number }[]): void {
    spots.forEach(({ x, y }, i) => Object.assign(this.spots[i]!, { x, y }));
    this.tries = 0;
    this.restart();
  }

  gapOf(a: number, b: number): Gap {
    return this.gaps[a]!.get(b) ?? this.plain;
  }

  /**
   * Moves the cards on along the flow, never back, as little as keeps every
   * two a gap apart and every line along the flow running with it. Cards
   * go one at a time, each after the cards a kept line puts before it, and
   * else in order along the flow: each moves past every card already
   * placed that it's too near. Round a loop of kept lines, the earliest
   * card left goes first.
   *
   * With `reaching`, blocks packed in place of cards, such as an area's
   * box and two cards next to each other, may have kept lines round a loop
   * between them: one block reaches before another and past it, so it sits
   * beside it. Round a loop of kept lines, the earliest card left that the
   * others in the loop let start first goes first, and the loop's cards
   * all take their places along the flow then (see `placeLoop`); a card
   * placed after one a kept line puts it before goes no later than the
   * line lets it; and a card round a loop too near another moves across the
   * flow past it, rather than along.
   */
  spread(): void {
    const { spots, rules } = this;
    const down = this.order.direction === "down";
    const [along, alongSize, across, acrossSize] = down ? (["y", "height", "x", "width"] as const) : (["x", "width", "y", "height"] as const);
    const placed: number[] = [];
    const isPlaced = spots.map(() => false);
    const waiting = (c: number) => rules[c]!.some(({ other, first }) => !first && !isPlaced[other]);
    // Whether card `c` may start no later than every card left that a kept line puts before it, as blocks may when their cards sit inside them.
    const mayLead = (c: number) => this.reaching && rules[c]!.every(({ other, first, gap }) => first || isPlaced[other] || spots[other]![alongSize] + gap <= 0);
    const byStart = spots.map((_, i) => i).sort((a, b) => spots[a]![along] - spots[b]![along] || a - b);
    const loops = this.reaching ? loopsOf(rules) : undefined;
    // Where along the flow each card round a loop goes, worked out for the whole loop when its first card is placed.
    const loopAt = new Map<number, number>();
    while (placed.length < spots.length) {
      // The earliest card with every card kept before it placed, or, round a loop of kept lines, the earliest left that may lead, if any, or else the earliest.
      const c = byStart.find((i) => !isPlaced[i] && !waiting(i)) ?? byStart.find((i) => !isPlaced[i] && mayLead(i)) ?? byStart.find((i) => !isPlaced[i])!;
      const spot = spots[c]!;
      if (loops && !loopAt.has(c)) this.placeLoop(spots.flatMap((_, i) => (loops[i] === loops[c] && !isPlaced[i] ? [i] : [])), isPlaced, loopAt);
      let at = loopAt.get(c) ?? spot[along];
      // A card placed after one a kept line puts it before goes no later than that line lets it.
      if (this.reaching && !loopAt.has(c)) for (const { other, first, gap } of rules[c]!) if (first && isPlaced[other]) at = Math.min(at, spots[other]![along] - spot[alongSize] - gap);
      for (const { other, first, gap } of rules[c]!) if (!first && isPlaced[other]) at = Math.max(at, spots[other]![along] + spots[other]![alongSize] + gap);
      // A card round a loop keeps its place along the flow, which keeps the loop's lines, and moves across it instead.
      const onLoop = (o: number) => loops !== undefined && (loops[o] === loops[c] || loopAt.has(c));
      for (let moved = true; moved; ) {
        moved = false;
        for (const o of placed) {
          const other = spots[o]!;
          const gap = this.gapOf(c, o);
          const [gapAlong, gapAcross] = down ? [gap.y, gap.x] : [gap.x, gap.y];
          const besideAcross = spot[across] < other[across] + other[acrossSize] + gapAcross && other[across] < spot[across] + spot[acrossSize] + gapAcross;
          const tooNear = at < other[along] + other[alongSize] + gapAlong && other[along] < at + spot[alongSize] + gapAlong;
          if (besideAcross && tooNear) {
            if (onLoop(o)) spot[across] = other[across] + other[acrossSize] + gapAcross;
            else at = other[along] + other[alongSize] + gapAlong;
            moved = true;
          }
        }
      }
      spot[along] = at;
      placed.push(c);
      isPlaced[c] = true;
    }
    this.restart();
  }

  /**
   * Where along the flow the cards round one loop of kept lines, `loop`,
   * go, into `loopAt`: each as early as the lines between them and those
   * from the cards already placed let it, the whole loop moved on as far
   * as its earliest card's own place allows. Nothing when there's just one
   * card, or the lines go round further along and can't all be kept.
   */
  private placeLoop(loop: readonly number[], isPlaced: readonly boolean[], loopAt: Map<number, number>): void {
    if (loop.length < 2) return;
    const { spots, rules } = this;
    const [along, alongSize] = this.order.direction === "down" ? (["y", "height"] as const) : (["x", "width"] as const);
    const inLoop = new Set(loop);
    // Each card's place after the loop's start, as the lines between them put it, as early as they let it.
    const after = new Map(loop.map((c) => [c, 0]));
    for (let round = 0, grew = true; grew; round++) {
      if (round > loop.length) return;
      grew = false;
      for (const c of loop)
        for (const { other, first, gap } of rules[c]!) {
          if (!first || !inLoop.has(other)) continue;
          const least = after.get(c)! + spots[c]![alongSize] + gap;
          if (least <= after.get(other)!) continue;
          after.set(other, least);
          grew = true;
        }
    }
    let start = Math.min(...loop.map((c) => spots[c]![along] - after.get(c)!));
    for (const c of loop)
      for (const { other, first, gap } of rules[c]!) if (!first && isPlaced[other]) start = Math.max(start, spots[other]![along] + spots[other]![alongSize] + gap - after.get(c)!);
    for (const c of loop) loopAt.set(c, start + after.get(c)!);
  }

  /** Moves one card at a time to a spot that lowers the cost, sweep after sweep, until none moves. */
  settle(): void {
    for (let sweep = 0; sweep < MOST_SWEEPS && this.tries < this.effort.tries; sweep++) {
      const before = this.cost.total;
      let moved = false;
      for (let c = 0; c < this.spots.length; c++) moved = this.moveBest(c) || moved;
      if (!moved || this.cost.total >= before - LOWER) break;
    }
  }

  /**
   * Squeezes the cards up and left, then lets them settle again from there,
   * keeping the result only when it costs less than before: whether it did.
   */
  squeezed(): boolean {
    const before = this.cost.total;
    const was = this.spots.map(({ x, y }) => ({ x, y }));
    const squeezes = { spots: this.spots, gapOf: (a: number, b: number) => this.gapOf(a, b), rules: this.rules, direction: this.order.direction };
    squeeze(squeezes, "y", this.top);
    squeeze(squeezes, "x", this.left);
    this.restart();
    // Squeezing may slide a card past one placed at an edge.
    this.toEdges();
    this.settle();
    if (this.cost.total < before - LOWER) return true;
    was.forEach(({ x, y }, i) => Object.assign(this.spots[i]!, { x, y }));
    this.restart();
    return false;
  }

  /** Weighs and files the cards afresh, wherever they are now. */
  private restart(): void {
    this.cost = this.costAt(this.spots);
    this.index = new BoxIndex(256);
    this.spots.forEach((spot, i) => this.index.add(i, spot));
  }

  /**
   * Moves card `c` to the free spot that lowers the cost most, if any does:
   * whether it moved. Crossings take longest to count, so they're counted
   * only for the few spots that cost least without them, and only those
   * that could still win once they're counted.
   */
  private moveBest(c: number): boolean {
    const spot = this.spots[c]!;
    const others: Bounds | undefined = this.cost.othersBounds(c);
    const now = this.cost.total;
    const crossNow = this.cost.crossingsOf(c, spot.x, spot.y);
    const most = now + this.cost.crossingCost(crossNow);
    const limits = this.hints?.limitsOf(c, this.spots) ?? [];
    const tried: { cost: number; x: number; y: number }[] = [];
    for (const o of this.anchorsOf(c)) {
      const anchor = this.spots[o]!;
      const gap = this.gapOf(c, o);
      const xs = spotsAlong(anchor.x, anchor.width, spot.width, gap.x);
      const ys = [...spotsAlong(anchor.y, anchor.height, spot.height, gap.y), ...this.levels[c]!.filter(({ other }) => other === o).map(({ by }) => anchor.y + by)];
      for (let i = 0; i < xs.length; i++) {
        const x = xs[i]!;
        if (x < this.left) continue;
        // Lined up with the anchor both ways, the card would sit on top of it.
        for (let j = i < 3 ? 3 : 0; j < ys.length; j++) {
          const y = ys[j]!;
          if (y < this.top || (x === spot.x && y === spot.y)) continue;
          this.tries++;
          // Weighing a spot is quicker than checking it's free, so spots are checked only once they're weighed and sorted.
          const k = this.cost.at(c, x, y, others);
          if (k < most - LOWER) tried.push({ cost: k, x, y });
        }
      }
    }
    tried.sort((a, b) => a.cost - b.cost);
    let best = { cost: now, x: spot.x, y: spot.y, crossed: 0 };
    let checked = 0;
    for (const t of tried) {
      if (checked === CROSSING_CHECKS || t.cost >= best.cost + this.cost.crossingCost(crossNow) - LOWER) break;
      if (!this.keepsOrder(c, t.x, t.y) || !this.fits(c, t.x, t.y)) continue;
      if (limits.length > 0 && !this.hints!.keeps(c, limits, { x: t.x, y: t.y, width: spot.width, height: spot.height })) continue;
      checked++;
      const crossed = this.cost.crossingsOf(c, t.x, t.y) - crossNow;
      const cost = t.cost + this.cost.crossingCost(crossed);
      if (cost < best.cost - LOWER) best = { cost, x: t.x, y: t.y, crossed };
    }
    if (best.x === spot.x && best.y === spot.y) return false;
    this.index.remove(c, spot);
    spot.x = best.x;
    spot.y = best.y;
    this.index.add(c, spot);
    this.cost.moved(c, best.crossed);
    return true;
  }

  /** Whether card `c` at (x, y) keeps its gap from every other card. */
  private fits(c: number, x: number, y: number): boolean {
    const { width, height } = this.spots[c]!;
    const box = { x, y, width, height };
    const wider = this.gaps[c]!;
    for (const [o, gap] of wider) if (!apart(box, this.spots[o]!, gap)) return false;
    const reach = Math.max(this.plain.x, this.plain.y);
    const near = this.index.near({ x: x - reach, y: y - reach, width: width + 2 * reach, height: height + 2 * reach });
    return near.every((o) => o === c || wider.has(o) || apart(box, this.spots[o]!, this.plain));
  }

  /** Whether every card keeps every line it has along the flow running with it, where it is now. */
  keepsEveryOrder(): boolean {
    return this.spots.every((spot, c) => this.keepsOrder(c, spot.x, spot.y));
  }

  /** Whether card `c` at (x, y) keeps every line it has along the flow running with it. */
  private keepsOrder(c: number, x: number, y: number): boolean {
    const own = alongFlow({ x, y, width: this.spots[c]!.width, height: this.spots[c]!.height }, this.order.direction);
    return this.rules[c]!.every(({ other, first, gap }) => {
      const them = alongFlow(this.spots[other]!, this.order.direction);
      return first ? own.end + gap <= them.start : them.end + gap <= own.start;
    });
  }

  /**
   * The cards card `c` is tried beside, in order: every other card, or with
   * many cards, the ones it's joined to and then the ones whose middles are
   * nearest its own, MOST_ANCHORS in all.
   */
  private anchorsOf(c: number): number[] {
    const { spots } = this;
    const others = spots.map((_, i) => i).filter((i) => i !== c);
    if (others.length <= MOST_ANCHORS) return others;
    const middle = (s: Spot) => ({ x: s.x + s.width / 2, y: s.y + s.height / 2 });
    const own = middle(spots[c]!);
    const distance = (i: number) => {
      const m = middle(spots[i]!);
      return Math.abs(m.x - own.x) + Math.abs(m.y - own.y);
    };
    const neighbours = this.neighbours[c]!;
    const joined = [...neighbours].filter((i) => i !== c).sort((a, b) => a - b);
    const nearest = others.filter((i) => !neighbours.has(i)).sort((a, b) => distance(a) - distance(b) || a - b);
    return [...joined, ...nearest].slice(0, Math.max(MOST_ANCHORS, joined.length));
  }
}

/**
 * Where a card `size` long may go along one axis beside a card at `start`
 * that's `length` long: lined up with its start, its end or its middle, or
 * `gap` past either end.
 */
function spotsAlong(start: number, length: number, size: number, gap: number): number[] {
  return [start, start + length - size, start + (length - size) / 2, start + length + gap, start - size - gap];
}

/**
 * Each card's loop of kept lines, by a number the cards on one loop share:
 * cards that lead to each other along the rules, each way, share one, and
 * every other card has its own.
 */
function loopsOf(rules: readonly (readonly Rule[])[]): number[] {
  const after = rules.map((own) => own.flatMap(({ other, first }) => (first ? [other] : [])));
  const before = rules.map((own) => own.flatMap(({ other, first }) => (first ? [] : [other])));
  // Kosaraju's way: the cards in the order their walk along the rules finishes, then walked back against them, last finished first.
  const finished: number[] = [];
  const seen = rules.map(() => false);
  for (let start = 0; start < rules.length; start++) {
    if (seen[start]) continue;
    seen[start] = true;
    const stack: [number, number][] = [[start, 0]];
    while (stack.length > 0) {
      const top = stack[stack.length - 1]!;
      const next = after[top[0]]![top[1]++];
      if (next === undefined) {
        finished.push(top[0]);
        stack.pop();
      } else if (!seen[next]) {
        seen[next] = true;
        stack.push([next, 0]);
      }
    }
  }
  const loop = rules.map(() => -1);
  for (const start of finished.reverse()) {
    if (loop[start] !== -1) continue;
    loop[start] = start;
    const stack = [start];
    for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
      for (const other of before[at]!) {
        if (loop[other] !== -1) continue;
        loop[other] = start;
        stack.push(other);
      }
    }
  }
  return loop;
}

/** Whether two boxes are at least the gap apart, side by side or one above the other. */
export function apart(a: { x: number; y: number; width: number; height: number }, b: Spot, gap: Gap): boolean {
  return a.x + a.width + gap.x <= b.x || b.x + b.width + gap.x <= a.x || a.y + a.height + gap.y <= b.y || b.y + b.height + gap.y <= a.y;
}

/**
 * Each card's lines along the flow, and the reading order's steps, with
 * the gap each keeps: as wide as the two cards need, less how far inside
 * their blocks the line's own cards sit, for blocks packed in place of
 * cards (see `Ordered`). A line into a card placed at the edge the flow
 * starts at, or out of one at the edge it ends at, is left out: the reading
 * order already lets such a line run back (see `turnedRound`), and the
 * card's hint must hold. Between blocks of cards next to each other, the
 * blocks have left out such lines themselves (see `Ordered.byCards`). The
 * steps are always kept: they're what lets an area's box reach where the
 * hints need it (see `hintsInBoxes`).
 */
function rulesOf(order: ReadingOrder, cardCount: number, gapOf: (a: number, b: number) => Gap, hints: EdgeHints | undefined): Rule[][] {
  const rules = Array.from({ length: cardCount }, () => [] as Rule[]);
  const lines = order.kept.filter((kept): kept is Ordered => kept !== undefined && (kept.byCards === true || !hints?.turns(kept.first, kept.then, order.direction)));
  for (const { first, then, inset = 0, gap: fixed } of [...lines, ...(order.steps ?? [])]) {
    const gap = (fixed ?? (order.direction === "down" ? gapOf(first, then).y : gapOf(first, then).x)) - inset;
    rules[first]!.push({ other: then, first: true, gap });
    rules[then]!.push({ other: first, first: false, gap });
  }
  return rules;
}

