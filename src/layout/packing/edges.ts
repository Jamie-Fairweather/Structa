/**
 * Placement hints in packing: each card placed at an edge reaches at least
 * as far toward it as every other card packed with it, which are the cards
 * and areas' boxes in its own frame (see `hints.ts`). Cards are measured
 * by their outlines, as they're drawn, and blocks by their outlines too:
 * an area's box, or a card's with the notes about it. Packing keeps that as
 * a rule, as it keeps the reading order: a card only moves to a spot where
 * every hint still holds (see `limitsOf`). Where it starts from may not
 * keep them, as ELK can't put a card at the edge beside the flow, so first
 * the placed cards are moved out to their edges (see `moveOut`).
 */
import type { Box } from "../../geometry";
import type { Direction } from "../../input";
import { flowAxis, LEEWAY, reach, type Edge } from "../hints";
import type { Spot } from "./cost";
import type { Gap } from "./gaps";
import type { Rule } from "./squeeze";

/**
 * What a card that moves must keep, while the others stay where they are:
 * reaching at least `bound` toward `edge`, as a placed card must reach as
 * far as any other, or at most `bound`, as no card may reach past one
 * placed there.
 */
export interface Limit {
  readonly edge: Edge;
  readonly least: boolean;
  readonly bound: number;
}

/**
 * The placement hints of cards packed together: each card's edge, by its
 * place in the list, none for a card that isn't placed; and each card's
 * outline, from its box's top-left corner, none for one drawn filling it.
 */
export class EdgeHints {
  /** The cards that are placed, in order. */
  private readonly placed: readonly number[];

  constructor(
    private readonly edges: readonly (Edge | undefined)[],
    private readonly outlines: readonly (Box | undefined)[],
  ) {
    this.placed = edges.flatMap((edge, c) => (edge ? [c] : []));
  }

  /** The hints of these cards, or none when no card is placed. */
  static of(edges: readonly (Edge | undefined)[], outlines: readonly (Box | undefined)[]): EdgeHints | undefined {
    return edges.some((edge) => edge !== undefined) ? new EdgeHints(edges, outlines) : undefined;
  }

  /** How far card `c`'s outline reaches toward `edge` with its box at `at`. */
  private reachOf(c: number, at: Spot, edge: Edge): number {
    const { width, height } = this.outlines[c] ?? at;
    const { x, y } = this.outlines[c] ?? { x: 0, y: 0 };
    return reach({ x: at.x + x, y: at.y + y, width, height }, edge);
  }

  /** Whether every hint holds with the cards at `spots`. */
  holds(spots: readonly Spot[]): boolean {
    return this.placed.every((h) => this.holdsFor(h, spots));
  }

  private holdsFor(h: number, spots: readonly Spot[]): boolean {
    const edge = this.edges[h]!;
    const own = this.reachOf(h, spots[h]!, edge);
    return spots.every((spot, c) => c === h || this.reachOf(c, spot, edge) <= own + LEEWAY);
  }

  /** What card `c` must keep wherever it moves, the other cards staying at `spots`. */
  limitsOf(c: number, spots: readonly Spot[]): Limit[] {
    const limits: Limit[] = [];
    const own = this.edges[c];
    if (own) limits.push({ edge: own, least: true, bound: Math.max(...spots.flatMap((spot, o) => (o === c ? [] : [this.reachOf(o, spot, own)]))) });
    for (const h of this.placed) if (h !== c) limits.push({ edge: this.edges[h]!, least: false, bound: this.reachOf(h, spots[h]!, this.edges[h]!) });
    return limits;
  }

  /** Whether card `c` with its box at `at` keeps `limits`. */
  keeps(c: number, limits: readonly Limit[], at: Spot): boolean {
    return limits.every(({ edge, least, bound }) => {
      const r = this.reachOf(c, at, edge);
      return least ? r >= bound - LEEWAY : r <= bound + LEEWAY;
    });
  }

  /**
   * Whether a line along the flow from card `first` to card `then` would
   * break a hint, so it can't keep its order: `then` is placed at the edge
   * the flow starts at, or `first` at the edge it ends at.
   */
  turns(first: number, then: number, direction: Direction): boolean {
    const axis = flowAxis(direction);
    const [a, b] = [this.edges[first], this.edges[then]];
    return (b?.axis === axis && !b.far) || (a?.axis === axis && a.far);
  }

  /** The cards placed at the edge on `axis`'s far end, or its near end, by their place in the list. */
  private at(axis: "x" | "y", far: boolean): number[] {
    return this.placed.filter((c) => this.edges[c]!.axis === axis && this.edges[c]!.far === far);
  }

  /**
   * Moves the cards placed at either edge across `axis`, where that edge's
   * hints don't all hold, out past every other card, keeping the gap each
   * two cards keep, `gapOf`, and lines their outlines up there on that edge.
   * They move along `axis` only, so they come near no other card; but cards
   * placed at one edge may come to overlap each other (see `lineUp`).
   *
   * Along the flow, with the lines kept in order, `rules`, the cards that
   * must come after a card placed at the edge the flow ends at, or before
   * one at the edge it starts at, are carried out with it (see `carry`).
   * A card placed next to others packs as one block with them (see
   * `next-to.ts`), and a line from a card before the placed one in its
   * block runs to a card that sits beside the block, level with the placed
   * card: moved past it, that line would run back. Gives whether any card
   * moved.
   */
  moveOut(spots: Spot[], axis: "x" | "y", gapOf: (a: number, b: number) => Gap, rules?: readonly (readonly Rule[])[]): boolean {
    const size = axis === "x" ? "width" : "height";
    // Where each card's outline starts and ends along `axis`, from its box's start.
    const start = (c: number) => this.outlines[c]?.[axis] ?? 0;
    const end = (c: number) => start(c) + (this.outlines[c]?.[size] ?? spots[c]![size]);
    let moved = false;
    for (const far of [false, true]) {
      const placed = this.at(axis, far);
      if (placed.length === 0 || placed.every((h) => this.holdsFor(h, spots))) continue;
      const carried = rules ? beyond(placed, far, rules) : new Set<number>();
      const moving = new Set([...placed, ...carried]);
      const others = spots.flatMap((_, c) => (moving.has(c) ? [] : [c]));
      const gap = Math.max(0, ...placed.flatMap((h) => others.map((o) => gapOf(h, o)[axis])));
      if (far) {
        // Every placed card's outline ends at `line`, and its box starts a gap past every other card's.
        const line =
          others.length > 0 ? Math.max(...others.map((o) => spots[o]![axis] + spots[o]![size])) + gap + Math.max(...placed.map(end)) : Math.max(...placed.map((h) => spots[h]![axis] + end(h)));
        for (const h of placed) spots[h]![axis] = line - end(h);
      } else {
        // Every placed card's outline starts at `line`, and its box ends a gap before every other card's.
        const line =
          others.length > 0
            ? Math.min(...others.map((o) => spots[o]![axis])) - gap - Math.max(...placed.map((h) => spots[h]![size] - start(h)))
            : Math.min(...placed.map((h) => spots[h]![axis] + start(h)));
        for (const h of placed) spots[h]![axis] = line - start(h);
      }
      if (carried.size > 0) {
        this.lineUpAt(spots, axis, far, gapOf);
        carry(spots, axis, far, carried, rules!, gapOf);
      }
      moved = true;
    }
    return moved;
  }

  /**
   * Moves apart the cards placed at one edge across `axis` that now sit too
   * near each other, along the other axis, each past the ones before it
   * there: they stay lined up on their edge, and past every other card.
   */
  lineUp(spots: Spot[], axis: "x" | "y", gapOf: (a: number, b: number) => Gap): void {
    for (const far of [false, true]) this.lineUpAt(spots, axis, far, gapOf);
  }

  /** Lines up the cards placed at the edge on `axis`'s far end, or its near end (see `lineUp`). */
  private lineUpAt(spots: Spot[], axis: "x" | "y", far: boolean, gapOf: (a: number, b: number) => Gap): void {
    const placed = this.at(axis, far).sort((a, b) => spots[a]![across(axis)] - spots[b]![across(axis)] || a - b);
    placed.forEach((c, k) => clear(spots, c, placed.slice(0, k), axis, gapOf));
  }
}

/** The other axis. */
function across(axis: "x" | "y"): "x" | "y" {
  return axis === "x" ? "y" : "x";
}

/**
 * Moves card `c` across `axis`, onward, past each of the cards `others`
 * it sits too near, beside it along `axis`, until it's near none of them.
 */
function clear(spots: Spot[], c: number, others: readonly number[], axis: "x" | "y", gapOf: (a: number, b: number) => Gap): void {
  const [other, otherSize, size] = axis === "x" ? (["y", "height", "width"] as const) : (["x", "width", "height"] as const);
  const spot = spots[c]!;
  for (let moved = true; moved; ) {
    moved = false;
    for (const o of others) {
      const them = spots[o]!;
      const gap = gapOf(c, o);
      const beside = spot[axis] < them[axis] + them[size] + gap[axis] && them[axis] < spot[axis] + spot[size] + gap[axis];
      const near = spot[other] < them[other] + them[otherSize] + gap[other] && them[other] < spot[other] + spot[otherSize] + gap[other];
      if (beside && near) {
        spot[other] = them[other] + them[otherSize] + gap[other];
        moved = true;
      }
    }
  }
}

/**
 * The cards that must come after any of the cards `placed`, `far`, or
 * before any of them, by the lines kept in order, `rules`, through however
 * many lines.
 */
function beyond(placed: readonly number[], far: boolean, rules: readonly (readonly Rule[])[]): Set<number> {
  const found = new Set<number>();
  const seen = new Set(placed);
  const stack = [...placed];
  for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
    for (const { other, first } of rules[at]!) {
      if (first !== far || seen.has(other)) continue;
      seen.add(other);
      found.add(other);
      stack.push(other);
    }
  }
  return found;
}

/**
 * Places the cards `carried` out along `axis`, the flow, with the cards
 * placed at its far end, or its near end, now moved out there: each, after
 * those of them a line puts before it, goes as near the placed cards as
 * its lines let it, the gap they keep after every card they come after,
 * or before every card they come before; then on across the flow past any
 * card it's too near (see `clear`). Round a loop of lines, the card
 * furthest back goes first. So the lines keep their order, and the cards
 * stay a gap apart.
 */
function carry(spots: Spot[], axis: "x" | "y", far: boolean, carried: ReadonlySet<number>, rules: readonly (readonly Rule[])[], gapOf: (a: number, b: number) => Gap): void {
  const size = axis === "x" ? "width" : "height";
  const left = new Set(carried);
  // The lines from the cards each card comes after, `far`, or before.
  const behind = (c: number) => rules[c]!.filter(({ first }) => first !== far);
  const back = (c: number) => (far ? spots[c]![axis] : -spots[c]![axis]);
  while (left.size > 0) {
    const waiting = [...left].sort((a, b) => back(a) - back(b) || a - b);
    const c = waiting.find((w) => behind(w).every(({ other }) => !left.has(other))) ?? waiting[0]!;
    const spot = spots[c]!;
    spot[axis] = far
      ? Math.max(...behind(c).map(({ other, gap }) => spots[other]![axis] + spots[other]![size] + gap))
      : Math.min(...behind(c).map(({ other, gap }) => spots[other]![axis] - gap - spot[size]));
    left.delete(c);
    clear(
      spots,
      c,
      spots.flatMap((_, o) => (o === c || left.has(o) ? [] : [o])),
      axis,
      gapOf,
    );
  }
}
