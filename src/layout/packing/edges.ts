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
   * placed at one edge may come to overlap each other (see `lineUp`). Gives
   * whether any moved.
   */
  moveOut(spots: Spot[], axis: "x" | "y", gapOf: (a: number, b: number) => Gap): boolean {
    const size = axis === "x" ? "width" : "height";
    // Where each card's outline starts and ends along `axis`, from its box's start.
    const start = (c: number) => this.outlines[c]?.[axis] ?? 0;
    const end = (c: number) => start(c) + (this.outlines[c]?.[size] ?? spots[c]![size]);
    let moved = false;
    for (const far of [false, true]) {
      const placed = this.at(axis, far);
      if (placed.length === 0 || placed.every((h) => this.holdsFor(h, spots))) continue;
      const isPlaced = new Set(placed);
      const others = spots.flatMap((_, c) => (isPlaced.has(c) ? [] : [c]));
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
    const [other, otherSize, size] = axis === "x" ? (["y", "height", "width"] as const) : (["x", "width", "height"] as const);
    for (const far of [false, true]) {
      const placed = this.at(axis, far).sort((a, b) => spots[a]![other] - spots[b]![other] || a - b);
      placed.forEach((c, k) => {
        const spot = spots[c]!;
        for (let moved = true; moved; ) {
          moved = false;
          for (const o of placed.slice(0, k)) {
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
      });
    }
  }
}
