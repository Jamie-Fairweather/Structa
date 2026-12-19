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
import type { Frame, LayoutLine, PlacedCard } from "../model";
import { alongFlow, type ReadingOrder } from "../reading-order";
import { PackingCost, type Bounds, type LinkRows, type Spot } from "./cost";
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

/** One arrangement of the cards packing gives: where each card goes, and what that costs (see `cost.ts`). */
export interface Packing<C> {
  readonly cards: PlacedCard<C>[];
  readonly cost: number;
}

/**
 * A few arrangements of the cards moved closer together, in the order
 * given, the one that costs least first: one settled from where ELK put
 * them, and others settled from the fresh starts that cost least (see
 * `fresh.ts`), as many as EFFORT allows. A fresh start places each card
 * after every card a kept line puts before it, so it keeps the reading
 * order; one that settles breaking it anyway is dropped. The picture never
 * grows up or left of where ELK's cards start, and its shape is weighed
 * with `frame` round it.
 */
export function pack<C extends { readonly width: number; readonly height: number; readonly core?: Box }, L extends LayoutLine>(
  cards: readonly PlacedCard<C>[],
  lines: readonly L[],
  order: ReadingOrder,
  frame: Frame,
): Packing<C>[] {
  if (cards.length < 2) return [{ cards: [...cards], cost: 0 }];
  const effort = EFFORT.find((e) => cards.length <= e.cards)!;
  const packer = new Packer(cards, lines, order, frame, effort);
  const packings = [packer.packed()];
  const ranked = (effort.fresh > 0 ? freshStarts(packer.fresh()) : [])
    .map((spots) => ({ spots, cost: packer.costOf(spots) }))
    .sort((a, b) => a.cost - b.cost);
  for (const { spots } of ranked.slice(0, effort.fresh)) {
    packer.startFrom(spots);
    const packed = packer.packed();
    if (packer.keepsEveryOrder()) packings.push(packed);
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
  readonly left: number;
  readonly top: number;
  private tries = 0;

  /** Where in each card's box the card its lines join is, for a card packed with its notes (see `notes.ts`). */
  private readonly cores: readonly (Box | undefined)[];

  constructor(
    cards: readonly PlacedCard<{ readonly width: number; readonly height: number; readonly core?: Box }>[],
    lines: readonly LayoutLine[],
    private readonly order: ReadingOrder,
    private readonly frame: Frame,
    private readonly effort: Effort,
  ) {
    this.spots = cards.map(({ card, x, y }) => ({ x, y, width: card.width, height: card.height }));
    this.cores = cards.map(({ card }) => card.core);
    const joining = lines.filter((line) => line.from !== line.to);
    this.links = joining.map((line) => [line.from, line.to] as const);
    const middle = (span: { top: number; bottom: number }) => (span.top + span.bottom) / 2;
    this.rows = joining.map(({ ports }) => (ports ? ([middle(ports.from), middle(ports.to)] as const) : undefined));
    this.levels = this.spots.map(() => []);
    this.rows.forEach((rows, k) => {
      if (!rows) return;
      const [a, b] = this.links[k]!;
      this.levels[a]!.push({ other: b, by: rows[1] - rows[0] });
      this.levels[b]!.push({ other: a, by: rows[0] - rows[1] });
    });
    this.cost = this.costAt(this.spots);
    this.plain = plainGap(lines);
    this.gaps = labelGaps(lines, cards.length, this.plain);
    this.neighbours = this.spots.map(() => new Set<number>());
    for (const [a, b] of this.links) {
      this.neighbours[a]!.add(b);
      this.neighbours[b]!.add(a);
    }
    this.rules = rulesOf(order, cards.length, (a, b) => this.gapOf(a, b));
    this.spots.forEach((spot, i) => this.index.add(i, spot));
    this.left = Math.min(...this.spots.map((s) => s.x));
    this.top = Math.min(...this.spots.map((s) => s.y));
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
    return new PackingCost(spots, this.links, this.frame, this.effort.counted, this.rows, this.cores);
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

/** Whether two boxes are at least the gap apart, side by side or one above the other. */
export function apart(a: { x: number; y: number; width: number; height: number }, b: Spot, gap: Gap): boolean {
  return a.x + a.width + gap.x <= b.x || b.x + b.width + gap.x <= a.x || a.y + a.height + gap.y <= b.y || b.y + b.height + gap.y <= a.y;
}

/** Each card's lines along the flow, with the gap each keeps: as wide as the two cards need. */
function rulesOf(order: ReadingOrder, cardCount: number, gapOf: (a: number, b: number) => Gap): Rule[][] {
  const rules = Array.from({ length: cardCount }, () => [] as Rule[]);
  for (const kept of order.kept) {
    if (!kept) continue;
    const { first, then } = kept;
    const gap = order.direction === "down" ? gapOf(first, then).y : gapOf(first, then).x;
    rules[first]!.push({ other: then, first: true, gap });
    rules[then]!.push({ other: first, first: false, gap });
  }
  return rules;
}

