/**
 * Notes in the compact layout. ELK places each note beside the card it's
 * about, a short way off, joined by its connector. Packing moves the card
 * and its notes as one: each such card and its notes become one block, the
 * box round them, with the notes kept where ELK put them beside the card.
 * So a note always sits beside its card, its connector short and straight,
 * and packing makes room for both. A note about nothing packs on its own.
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
  cards: readonly PlacedCard<C>[],
  lines: readonly L[],
  order: ReadingOrder,
): NoteBlocks<C, L> | undefined {
  const about = cards.map((): number | undefined => undefined);
  for (const line of lines) if (isConnector(cards, line) && cards[line.to]!.card.note !== true) about[line.from] = line.to;
  if (about.every((owner) => owner === undefined)) return undefined;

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
