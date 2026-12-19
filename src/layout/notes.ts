/**
 * Notes in the compact layout. ELK places each note beside the card it's
 * about, a short way off, joined by its connector. Packing moves the card
 * and its notes as one: each such card and its notes become one block, the
 * box round them, with the notes kept where ELK put them beside the card,
 * or on its other side when a loop comes back round theirs (see
 * `givingWay`). So a note always sits beside its card, its connector short
 * and straight, and packing makes room for both. A note about nothing
 * packs on its own.
 */
import type { LayoutCard, LayoutLine, PlacedCard } from "./model";
import type { ReadingOrder } from "./reading-order";

/** A block packing moves as one: a card with its notes, or a card alone. */
export interface Block {
  readonly width: number;
  readonly height: number;
}

/**
 * What packing gets in place of the cards when some are notes about other
 * cards: the blocks, as ELK placed them, the lines between blocks, and
 * those lines' reading order; and how to place every card once the blocks
 * have moved.
 */
export interface NoteBlocks<C, L> {
  readonly blocks: readonly PlacedCard<Block>[];
  readonly lines: readonly L[];
  readonly order: ReadingOrder;
  readonly place: (blocks: readonly PlacedCard<Block>[]) => PlacedCard<C>[];
}

/**
 * The blocks to pack `cards` in, joined by `lines` in reading order
 * `order`: none when no card is a note joined to another, so packing works
 * on the cards themselves. A note's connector is a line from the note to
 * the card it's about.
 */
export function noteBlocks<C extends LayoutCard, L extends LayoutLine>(
  elkCards: readonly PlacedCard<C>[],
  lines: readonly L[],
  order: ReadingOrder,
): NoteBlocks<C, L> | undefined {
  const about = elkCards.map((): number | undefined => undefined);
  for (const line of lines) if (isConnector(elkCards, line) && elkCards[line.to]!.card.note !== true) about[line.from] = line.to;
  if (about.every((owner) => owner === undefined)) return undefined;
  const cards = givingWay(elkCards, lines, order, about);

  // Each card's block, by the card its block is built round: its own, or the card it's a note about.
  const owners = [...new Set(cards.map((_, i) => about[i] ?? i))].sort((a, b) => a - b);
  const blockOf = new Map(owners.map((owner, b) => [owner, b]));
  const members = owners.map((owner) => cards.flatMap((_, i) => ((about[i] ?? i) === owner ? [i] : [])));
  const blocks = members.map((inside): PlacedCard<Block> => {
    const left = Math.min(...inside.map((i) => cards[i]!.x));
    const top = Math.min(...inside.map((i) => cards[i]!.y));
    const right = Math.max(...inside.map((i) => cards[i]!.x + cards[i]!.card.width));
    const bottom = Math.max(...inside.map((i) => cards[i]!.y + cards[i]!.card.height));
    return { card: { width: right - left, height: bottom - top }, x: left, y: top };
  });
  const block = (i: number) => blockOf.get(about[i] ?? i)!;

  // Lines inside a block, a note's own connector, move with it; every other line joins two blocks, or a block to itself.
  const between = lines.flatMap((line, k) => (about[line.from] !== undefined && line.to === about[line.from] ? [] : [{ line, k }]));
  const kept = between.map(({ k }) => {
    const ordered = order.kept[k];
    return ordered && { first: block(ordered.first), then: block(ordered.then) };
  });
  return {
    blocks,
    lines: between.map(({ line }) => ({ ...line, from: block(line.from), to: block(line.to) })),
    order: { direction: order.direction, kept },
    place: (moved) =>
      cards.map(({ card, x, y }, i) => {
        const b = block(i);
        return { card, x: x + moved[b]!.x - blocks[b]!.x, y: y + moved[b]!.y - blocks[b]!.y };
      }),
  };
}

/** Whether a line is a note's connector: it starts at a note. */
export function isConnector(cards: readonly PlacedCard<LayoutCard>[], line: LayoutLine): boolean {
  return cards[line.from]!.card.note === true && line.from !== line.to;
}

/**
 * The cards with the notes on the side of their card that a loop comes
 * back round moved to the card's other side, mirrored across it: a line
 * running back against the flow meets its cards on their sides across the
 * flow (see `ReadingOrder`), and a note there would stand in its way. A
 * card's notes stay where they are when loops come back round both sides,
 * or when its notes sit on both.
 */
function givingWay<C extends LayoutCard>(
  cards: readonly PlacedCard<C>[],
  lines: readonly LayoutLine[],
  order: ReadingOrder,
  about: readonly (number | undefined)[],
): PlacedCard<C>[] {
  const axis = order.direction === "down" ? "x" : "y";
  const size = axis === "x" ? "width" : "height";
  const middle = (c: number) => cards[c]![axis] + cards[c]!.card[size] / 2;
  const { back } = order;
  if (!back) return [...cards];
  /** Whether the notes about `owner` all sit on the one side across the flow that every loop at it comes back round. */
  const inTheWay = (owner: number) => {
    const sides = new Set(cards.flatMap((_, i) => (about[i] === owner ? [Math.sign(middle(i) - middle(owner))] : [])));
    const loops = lines.flatMap((line, k) =>
      back[k] && (line.from === owner || line.to === owner) ? [Math.sign(middle(line.from === owner ? line.to : line.from) - middle(owner))] : [],
    );
    const [side] = sides;
    return sides.size === 1 && side !== 0 && loops.length > 0 && loops.every((way) => way === side);
  };
  // A card's notes move together, so they keep clear of each other as ELK placed them.
  return cards.map((placed, i) => {
    const owner = about[i];
    if (owner === undefined || !inTheWay(owner)) return placed;
    return { ...placed, [axis]: 2 * middle(owner) - middle(i) - placed.card[size] / 2 };
  });
}
