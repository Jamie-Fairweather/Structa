/**
 * The packing stage: moves the cards ELK placed closer together, each to a
 * free spot near the cards it's joined to, keeping the reading order.
 *
 * Starting from ELK's arrangement, each card in turn is tried at spots
 * beside other cards: lined up with one of its edges or its middle, or just
 * past it, a gap away. It moves to the spot that lowers the cost most (see
 * `cost.ts`), if any does, and sweeps over the cards go on until none moves.
 * Moving one card at a time can leave a gap no single card fits, so then
 * every card is squeezed up and left as far as it can go (see `squeeze.ts`),
 * and when that lowers the cost, the sweeps start again from there.
 *
 * A spot is free when it keeps the card a gap from every other card (see
 * `gaps.ts`), and keeps each line that holds the reading order running with
 * the flow, its later card a gap past its earlier one. Ties go to the spot
 * tried first, so the same cards always pack the same way.
 */
import { BoxIndex } from "../geometry";
import type { LayoutLine, PlacedCard } from "../model";
import { alongFlow, type ReadingOrder } from "../reading-order";
import { CARD_GAP } from "../spacing";
import { PackingCost, type Bounds, type Spot } from "./cost";
import { labelGaps, PLAIN_GAP, type Gap } from "./gaps";
import { squeeze, type Rule } from "./squeeze";

export { makeRoom } from "./room";

/** The most sweeps over the cards, each time they settle. */
const MOST_SWEEPS = 30;

/** The most times the cards are squeezed and settle again. */
const MOST_SQUEEZES = 4;

/**
 * With more cards than this, a card is only tried beside the cards it's
 * joined to and the ones nearest it, this many in all, so that big diagrams
 * still pack quickly.
 */
const MOST_ANCHORS = 80;

/** The most spots tried in all: big diagrams stop packing sooner. */
const MOST_TRIES = 3_000_000;

/** How much lower a cost must be to count as lower, so rounding never moves a card. */
const LOWER = 1e-6;

/**
 * The cards moved closer together, in the order given. The picture never
 * grows up or left of where ELK's cards start.
 */
export function pack<C extends { readonly width: number; readonly height: number }, L extends LayoutLine>(
  cards: readonly PlacedCard<C>[],
  lines: readonly L[],
  order: ReadingOrder,
): PlacedCard<C>[] {
  if (cards.length < 2) return [...cards];
  const packer = new Packer(cards, lines, order);
  packer.settle();
  for (let round = 0; round < MOST_SQUEEZES && packer.squeezed(); round++);
  return cards.map(({ card }, i) => ({ card, x: packer.spots[i]!.x, y: packer.spots[i]!.y }));
}

/** The cards as packing moves them, and everything it weighs them by. */
class Packer {
  readonly spots: Spot[];
  private cost: PackingCost;
  private readonly links: (readonly [number, number])[];
  private readonly gaps: Map<number, Gap>[];
  private readonly neighbours: Set<number>[];
  private readonly rules: Rule[][];
  private index = new BoxIndex(256);
  private readonly left: number;
  private readonly top: number;
  private tries = 0;

  constructor(
    cards: readonly PlacedCard<{ readonly width: number; readonly height: number }>[],
    lines: readonly LayoutLine[],
    private readonly order: ReadingOrder,
  ) {
    this.spots = cards.map(({ card, x, y }) => ({ x, y, width: card.width, height: card.height }));
    this.links = lines.filter((line) => line.from !== line.to).map((line) => [line.from, line.to] as const);
    this.cost = new PackingCost(this.spots, this.links);
    this.gaps = labelGaps(lines, cards.length);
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

  gapOf(a: number, b: number): Gap {
    return this.gaps[a]!.get(b) ?? PLAIN_GAP;
  }

  /** Moves one card at a time to a spot that lowers the cost, sweep after sweep, until none moves. */
  settle(): void {
    for (let sweep = 0; sweep < MOST_SWEEPS && this.tries < MOST_TRIES; sweep++) {
      let moved = false;
      for (let c = 0; c < this.spots.length; c++) moved = this.moveBest(c) || moved;
      if (!moved) break;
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
    this.cost = new PackingCost(this.spots, this.links);
    this.index = new BoxIndex(256);
    this.spots.forEach((spot, i) => this.index.add(i, spot));
  }

  /** Moves card `c` to the free spot that lowers the cost most, if any does: whether it moved. */
  private moveBest(c: number): boolean {
    const spot = this.spots[c]!;
    const others: Bounds | undefined = this.cost.othersBounds(c);
    let best = { cost: this.cost.total, x: spot.x, y: spot.y };
    for (const o of this.anchorsOf(c)) {
      const anchor = this.spots[o]!;
      const gap = this.gapOf(c, o);
      for (const x of spotsAlong(anchor.x, anchor.width, spot.width, gap.x)) {
        if (x < this.left) continue;
        for (const y of spotsAlong(anchor.y, anchor.height, spot.height, gap.y)) {
          if (y < this.top || (x === spot.x && y === spot.y)) continue;
          this.tries++;
          if (!this.fits(c, x, y) || !this.keepsOrder(c, x, y)) continue;
          const k = this.cost.at(c, x, y, others);
          if (k < best.cost - LOWER) best = { cost: k, x, y };
        }
      }
    }
    if (best.x === spot.x && best.y === spot.y) return false;
    this.index.remove(c, spot);
    spot.x = best.x;
    spot.y = best.y;
    this.index.add(c, spot);
    this.cost.moved(c);
    return true;
  }

  /** Whether card `c` at (x, y) keeps its gap from every other card. */
  private fits(c: number, x: number, y: number): boolean {
    const { width, height } = this.spots[c]!;
    const box = { x, y, width, height };
    const wider = this.gaps[c]!;
    for (const [o, gap] of wider) if (!apart(box, this.spots[o]!, gap)) return false;
    const near = this.index.near({ x: x - CARD_GAP, y: y - CARD_GAP, width: width + 2 * CARD_GAP, height: height + 2 * CARD_GAP });
    return near.every((o) => o === c || wider.has(o) || apart(box, this.spots[o]!, PLAIN_GAP));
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
