/**
 * Area boxes in the compact layout: which cards and areas each area holds,
 * the box round them wherever the cards are placed, and the room round
 * each area's name that lines keep out of. Each box is as tight round what
 * it holds as its padding allows, at least as wide as its name needs, so
 * the boxes follow the cards wherever packing and line drawing move them.
 */
import type { Box } from "../geometry";
import { nameRoom, overlaps } from "./geometry";
import type { LayoutArea, PlacedArea, PlacedCard } from "./model";

/** What's in one area, or in the picture outside every area: the cards and the areas right inside it, by their places in their lists. */
export interface AreaContent {
  readonly cards: readonly number[];
  readonly areas: readonly number[];
}

/**
 * The areas laid out as boxes, and what each holds. Areas are known by
 * their place in the list, each parent before the areas inside it, as
 * layout is given them.
 */
export class AreaBoxes<A extends LayoutArea> {
  /** What's right inside each area, by its place in the list. */
  readonly inside: readonly AreaContent[];
  /** What's outside every area: the cards in none, and the areas with no parent. */
  readonly top: AreaContent;
  /** Each card's own area, by its place in the list: none for a card in no area. */
  readonly areaOf: readonly (number | undefined)[];
  /** Each area's parent, by its place in the list: none for an area in no other. */
  readonly parentOf: readonly (number | undefined)[];

  constructor(
    readonly areas: readonly A[],
    cards: readonly { readonly area?: string }[],
  ) {
    const index = new Map(areas.map((area, i) => [area.id, i]));
    this.areaOf = cards.map(({ area }) => (area === undefined ? undefined : index.get(area)));
    this.parentOf = areas.map(({ parent }) => (parent === undefined ? undefined : index.get(parent)));
    const contentOf = (area: number | undefined): AreaContent => ({
      cards: cards.flatMap((_, c) => (this.areaOf[c] === area ? [c] : [])),
      areas: areas.flatMap((_, a) => (this.parentOf[a] === area ? [a] : [])),
    });
    this.inside = areas.map((_, a) => contentOf(a));
    this.top = contentOf(undefined);
  }

  /** The areas, each after every area inside it: the order to pack them in, inside out. */
  insideOut(): number[] {
    const order: number[] = [];
    const visit = (a: number) => {
      for (const child of this.inside[a]!.areas) visit(child);
      order.push(a);
    };
    for (const a of this.top.areas) visit(a);
    return order;
  }

  /** Every card in an area or in the areas inside it, at any depth. */
  cardsWithin(area: number): number[] {
    const { cards, areas } = this.inside[area]!;
    return [...cards, ...areas.flatMap((a) => this.cardsWithin(a))];
  }

  /** Whether area `inner` is `outer` or inside it, at any depth. */
  within(inner: number, outer: number): boolean {
    for (let a: number | undefined = inner; a !== undefined; a = this.parentOf[a]) if (a === outer) return true;
    return false;
  }

  /**
   * The box round each area, with its cards where `cards` says: round its
   * cards and the boxes of the areas inside it, its padding inside its
   * edges, and at least as wide as its name needs. In the order given.
   */
  round(cards: readonly PlacedCard<{ readonly width: number; readonly height: number }>[]): PlacedArea<A>[] {
    const boxes: Box[] = [];
    for (const a of this.insideOut()) {
      const { cards: own, areas } = this.inside[a]!;
      const held = [...own.map((c) => ({ x: cards[c]!.x, y: cards[c]!.y, width: cards[c]!.card.width, height: cards[c]!.card.height })), ...areas.map((child) => boxes[child]!)];
      boxes[a] = boxRound(this.areas[a]!, held);
    }
    return this.areas.map((area, a) => ({ area, ...boxes[a]! }));
  }

  /**
   * Whether boxes placed by `round` keep to what boxes promise: no two
   * overlap unless one is inside the other, and no card overlaps the box
   * of an area it isn't in.
   */
  apart(placed: readonly PlacedArea<A>[], cards: readonly PlacedCard<{ readonly width: number; readonly height: number }>[]): boolean {
    for (let a = 0; a < placed.length; a++) {
      for (let b = a + 1; b < placed.length; b++) {
        if (!this.within(a, b) && !this.within(b, a) && overlaps(placed[a]!, placed[b]!)) return false;
      }
      for (const [c, { x, y, card }] of cards.entries()) {
        const own = this.areaOf[c];
        if ((own === undefined || !this.within(own, a)) && overlaps(placed[a]!, { x, y, width: card.width, height: card.height })) return false;
      }
    }
    return true;
  }
}

/** The room round each placed area's name that lines keep out of, where the box is. */
export function nameRooms(placed: readonly PlacedArea<LayoutArea>[]): Box[] {
  return placed.map(({ area, x, y }) => {
    const room = nameRoom(area);
    return { ...room, x: x + room.x, y: y + room.y };
  });
}

/** The size of the box round content `width` by `height`, for an area: its padding round it, and at least its least width. */
export function boxSize(area: LayoutArea, width: number, height: number): { width: number; height: number } {
  const { top, side, bottom } = area.padding;
  return { width: Math.max(area.minWidth, width + 2 * side), height: height + top + bottom };
}

/** The box round `held`, for an area: its content's top-left corner is its padding in from the box's. */
function boxRound(area: LayoutArea, held: readonly Box[]): Box {
  const left = Math.min(...held.map((b) => b.x));
  const top = Math.min(...held.map((b) => b.y));
  const right = Math.max(...held.map((b) => b.x + b.width));
  const bottom = Math.max(...held.map((b) => b.y + b.height));
  return { x: left - area.padding.side, y: top - area.padding.top, ...boxSize(area, right - left, bottom - top) };
}
