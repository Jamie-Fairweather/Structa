/**
 * Notes in the compact layout. ELK places each note beside the card it's
 * about, a short way off, joined by its connector. Packing moves the card
 * and its notes as one: each such card and its notes become one block, the
 * box round them, with the notes kept where ELK put them beside the card.
 * Packing weighs a block's lines by the card itself, not the box round its
 * notes, so the lines to it run as straight as they would without them. So
 * a note always sits beside its card, its connector short and straight, and
 * packing makes room for both. A note about nothing packs on its own.
 *
 * A note across the flow from its card may stand in the way of a loop
 * coming back round that side to the card, and which side the loop comes
 * round is only known once the cards are packed. So when a line runs back
 * against the flow to or from a card with notes on one side across the
 * flow, its blocks are given a second way too, with those notes on the
 * card's other side (see `givingWay`), and both are packed.
 *
 * A card placed next to another packs in one block with it the same way,
 * with the notes about either, the cards moved next to each other first
 * (see `next-to.ts`).
 */
import type { Box } from "../geometry";
import type { Kept } from "./flow-room";
import { LEEWAY, type Edge } from "./hints";
import type { LayoutCard, LayoutLine, PlacedCard } from "./model";
import { besideEachOther, rootsOf, type Neighbours } from "./next-to";
import type { PackedLine } from "./packing";
import { labelGaps, plainGap, type Gap } from "./packing/gaps";
import type { Ordered, ReadingOrder } from "./reading-order";

/** What notes are worked out from: each card's size and whether it's a note, or a block packed in place of cards, such as an area's box. */
export type Noted = Pick<LayoutCard, "width" | "height" | "note"> & { readonly outline?: Box };

/**
 * A block packing moves as one: a card with its notes, or a card alone,
 * with where the card itself is in it, from its top-left corner, for a
 * card with notes, and the box round what's drawn of its cards.
 */
export interface Block {
  readonly width: number;
  readonly height: number;
  readonly core?: Box;
  readonly outline?: Box;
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
  /** The card each block is built round, by the block's place in the list: so a block is placed where its card is (see `hints.ts`). */
  readonly owners: readonly number[];
}

/**
 * The ways to pack `cards` in blocks, joined by `lines` in reading order
 * `order`: none when no card is a note joined to another, so packing works
 * on the cards themselves; else the blocks with the notes where ELK put
 * them, and when some stand where a loop may come back round, the blocks
 * with those notes on their cards' other sides too. A note's connector is
 * a line from the note to the card it's about. With `beside`, the cards
 * placed next to others, by its hints, pack in blocks with them too, and
 * there are blocks to pack even with no notes, keeping the lines along
 * the flow between them as `keeping` says (see `Keeping`).
 */
export function noteBlocks<C extends Noted, L extends LayoutLine>(
  cards: readonly PlacedCard<C>[],
  lines: readonly L[],
  order: ReadingOrder,
  beside?: Omit<Neighbours, "about" | "gapOf" | "flow"> & { readonly keeping?: Keeping },
): NoteBlocks<C, L>[] {
  const about = cards.map((): number | undefined => undefined);
  for (const line of lines) if (isConnector(cards, line) && cards[line.to]!.card.note !== true) about[line.from] = line.to;
  const hinted = beside !== undefined && beside.hints.some((hint) => hint !== undefined);
  if (!hinted && about.every((owner) => owner === undefined)) return [];
  const moved = givingWay(cards, lines, order, about);
  const ways = [cards, ...(moved ? [moved] : [])];
  if (!hinted) return ways.map((placed) => blocksOf(placed, lines, order, about, about));
  // Cards placed next to others pack in one block with them, from the card at the end of their hints (see `next-to.ts`).
  const roots = rootsOf(beside.hints);
  const together = cards.map((_, i) => roots[about[i] ?? i]);
  const gaps = labelGaps(lines, cards.length, plainGap(lines));
  const gapOf = (a: number, b: number) => gaps[a]!.get(b) ?? plainGap(lines);
  const { keeping = "blocks", ...neighbours } = beside;
  const flow = keeping === "stretch" ? { flow: keptAlong(order, gapOf) } : {};
  const edges = keeping === "blocks" ? undefined : beside.edges;
  return ways.map((placed) => blocksOf(besideEachOther(placed, { ...neighbours, about, gapOf, ...flow }), lines, order, about, together, edges));
}

/**
 * How blocks of cards next to each other keep the lines along the flow
 * between them, from the least asked to the most, as `compact` tries each
 * in turn while the layout finds no room. With `"blocks"`, a block whose
 * card is placed at the edge the flow starts or ends at is placed there as
 * a whole, so every line into it, or out of it, is a line the hint turns
 * round (see `EdgeHints.turns`). With `"cards"`, only a line into or out
 * of the cards level with the placed one is, and every other line between
 * blocks keeps the order of its own cards (see `Ordered.byCards`); and the
 * cards those lines put past the placed card move out to its edge with it
 * (see `EdgeHints.moveOut`). With `"stretch"`, the cards in each block
 * stand as far apart along the flow as those lines need, too (see
 * `flow-room.ts`).
 */
export type Keeping = "blocks" | "cards" | "stretch";

/**
 * The axis along the flow, and the lines `order` keeps in order and its
 * steps, each with the gap packing keeps between its cards along the flow
 * (see `rulesOf` in `packing/index.ts`).
 */
function keptAlong(order: ReadingOrder, gapOf: (a: number, b: number) => Gap): { axis: "x" | "y"; kept: Kept[] } {
  const axis = order.direction === "down" ? "y" : "x";
  const kept = [...order.kept.filter((o) => o !== undefined), ...(order.steps ?? [])].map(({ first, then, inset = 0, gap }) => ({ first, then, gap: (gap ?? gapOf(first, then)[axis]) - inset }));
  return { axis, kept };
}

/**
 * The blocks of `cards`, placed as they are, each card in the block of the
 * card `together` names, a note in the block of the card it's `about`.
 * Lines meet a block at the card it's built round, its core, and at any
 * other card but a note where that card is in it; and with cards placed
 * next to others, a line along the flow between two blocks keeps the
 * order of its own cards in them, rather than of the whole blocks (see
 * `Ordered`). The reading order's steps between cards are kept the same
 * way. With `edges`, a card placed at the edge the flow starts or ends
 * at is at that edge with the cards level with it in its block, so a line
 * into one of those, or out of one, is a line the hint turns round, and
 * isn't kept in order; but every other line between blocks is, though
 * its block is placed at an edge (see `Ordered.byCards`). Without, the
 * hint turns round every line into or out of its block.
 */
function blocksOf<C extends Noted, L extends LayoutLine>(
  cards: readonly PlacedCard<C>[],
  lines: readonly L[],
  order: ReadingOrder,
  about: readonly (number | undefined)[],
  together: readonly (number | undefined)[],
  edges?: readonly (Edge | undefined)[],
): NoteBlocks<C, L> {
  // Each card's block, by the card its block is built round: its own, the card it's a note about, or the one at the end of its hints.
  const ownerOf = (i: number) => together[i] ?? i;
  const owners = [...new Set(cards.map((_, i) => ownerOf(i)))].sort((a, b) => a - b);
  const blockOf = new Map(owners.map((owner, b) => [owner, b]));
  const members = owners.map((owner) => cards.flatMap((_, i) => (ownerOf(i) === owner ? [i] : [])));
  const blocks = members.map((inside, b): PlacedCard<Block> => {
    const left = Math.min(...inside.map((i) => cards[i]!.x));
    const top = Math.min(...inside.map((i) => cards[i]!.y));
    const right = Math.max(...inside.map((i) => cards[i]!.x + cards[i]!.card.width));
    const bottom = Math.max(...inside.map((i) => cards[i]!.y + cards[i]!.card.height));
    const size = { width: right - left, height: bottom - top };
    // The box round what's drawn of its cards, for placement hints, which measure cards as they're drawn.
    const drawn = inside.map((i) => {
      const { card, x, y } = cards[i]!;
      const outline = card.outline ?? { x: 0, y: 0, width: card.width, height: card.height };
      return { left: x + outline.x - left, top: y + outline.y - top, right: x + outline.x + outline.width - left, bottom: y + outline.y + outline.height - top };
    });
    const [oLeft, oTop] = [Math.min(...drawn.map((d) => d.left)), Math.min(...drawn.map((d) => d.top))];
    const outline = { x: oLeft, y: oTop, width: Math.max(...drawn.map((d) => d.right)) - oLeft, height: Math.max(...drawn.map((d) => d.bottom)) - oTop };
    if (inside.length === 1) return { card: { ...size, outline }, x: left, y: top };
    const { card, x, y } = cards[owners[b]!]!;
    return { card: { ...size, outline, core: { x: x - left, y: y - top, width: card.width, height: card.height } }, x: left, y: top };
  });
  const block = (i: number) => blockOf.get(ownerOf(i))!;
  const nextTo = together !== about;
  /** Card `i`'s box inside its block, for a card placed next to others that isn't the card its block is built round. */
  const inside = (i: number): Box | undefined => {
    if (!nextTo || ownerOf(i) === i) return undefined;
    const b = blocks[block(i)]!;
    return { x: cards[i]!.x - b.x, y: cards[i]!.y - b.y, width: cards[i]!.card.width, height: cards[i]!.card.height };
  };
  const down = order.direction === "down";
  /** How far card `i` starts and ends along the flow inside its block, and how long the block is. */
  const alongOf = (i: number) => {
    const b = blocks[block(i)]!;
    const [start, size] = down ? [cards[i]!.y - b.y, cards[i]!.card.height] : [cards[i]!.x - b.x, cards[i]!.card.width];
    return { start, end: start + size, length: down ? b.card.height : b.card.width };
  };

  // Lines inside a block, a note's own connector, move with it; every other line joins two blocks, or a block to itself.
  const between = lines.flatMap((line, k) => (about[line.from] !== undefined && line.to === about[line.from] ? [] : [{ line, k }]));
  /** Two cards kept in order, as their blocks: none when they're in the same block. */
  const ofBlocks = (ordered: Ordered): Ordered | undefined => {
    if (block(ordered.first) === block(ordered.then)) return undefined;
    const ends = { first: block(ordered.first), then: block(ordered.then) };
    if (!nextTo) return { ...ordered, ...ends };
    // The two blocks may come as much nearer as the cards sit inside them, as long as the cards keep their order.
    const [a, b] = [alongOf(ordered.first), alongOf(ordered.then)];
    const inset = (ordered.inset ?? 0) + a.length - a.end + b.start;
    return { ...ends, ...(inset !== 0 ? { inset } : {}), ...(ordered.gap !== undefined ? { gap: ordered.gap } : {}) };
  };
  /** Whether card `i` is level with its block's card placed at the edge the flow ends at, `far`, or starts at, at that end. */
  const atEdge = (i: number, far: boolean) => {
    const edge = edges![ownerOf(i)];
    if (edge?.axis !== (down ? "y" : "x") || edge.far !== far) return false;
    const [own, placed] = [alongOf(i), alongOf(ownerOf(i))];
    return far ? own.end >= placed.end - LEEWAY : own.start <= placed.start + LEEWAY;
  };
  const kept = between.map(({ k }) => {
    const ordered = order.kept[k];
    if (!ordered) return undefined;
    if (!nextTo || !edges) return ofBlocks(ordered);
    if (atEdge(ordered.first, true) || atEdge(ordered.then, false)) return undefined;
    const ends = ofBlocks(ordered);
    return ends && { ...ends, byCards: true as const };
  });
  const steps = (order.steps ?? []).flatMap((step) => ofBlocks(step) ?? []);
  return {
    blocks,
    owners,
    lines: between.map(({ line }) => {
      const [from, to] = [inside(line.from), inside(line.to)];
      const inBlock = (line as PackedLine).inBlock;
      const ends = from || to ? { inBlock: { ...inBlock, ...(from ? { from } : {}), ...(to ? { to } : {}) } } : {};
      return { ...line, from: block(line.from), to: block(line.to), ...ends };
    }),
    order: { direction: order.direction, kept, ...(steps.length > 0 ? { steps } : {}) },
    place: (moved) =>
      cards.map(({ card, x, y }, i) => {
        const b = block(i);
        return { card, x: x + moved[b]!.x - blocks[b]!.x, y: y + moved[b]!.y - blocks[b]!.y };
      }),
  };
}

/** Whether a line is a note's connector: it starts at a note. */
export function isConnector(cards: readonly PlacedCard<Noted>[], line: LayoutLine): boolean {
  return cards[line.from]!.card.note === true && line.from !== line.to;
}

/**
 * The cards with the notes that may stand in a loop's way moved to their
 * card's other side, mirrored across it: none when no note may. A line
 * running back against the flow meets its cards on their sides across the
 * flow (see `ReadingOrder`), so a note may stand in its way when it's
 * about one of the line's cards, and every note about that card sits on
 * one side across the flow. A card's notes move together, so they keep
 * clear of each other as ELK placed them.
 */
function givingWay<C extends Noted>(
  cards: readonly PlacedCard<C>[],
  lines: readonly LayoutLine[],
  order: ReadingOrder,
  about: readonly (number | undefined)[],
): PlacedCard<C>[] | undefined {
  const { back } = order;
  if (!back) return undefined;
  const axis = order.direction === "down" ? "x" : "y";
  const size = axis === "x" ? "width" : "height";
  const middle = (c: number) => cards[c]![axis] + cards[c]!.card[size] / 2;
  const looped = new Set(lines.flatMap((line, k) => (back[k] ? [line.from, line.to] : [])));
  const inTheWay = (owner: number) => {
    if (!looped.has(owner)) return false;
    const sides = new Set(cards.flatMap((_, i) => (about[i] === owner ? [Math.sign(middle(i) - middle(owner))] : [])));
    return sides.size === 1 && !sides.has(0);
  };
  const moving = cards.map((_, i) => about[i] !== undefined && inTheWay(about[i]));
  if (!moving.includes(true)) return undefined;
  return cards.map((placed, i) => (moving[i] ? { ...placed, [axis]: 2 * middle(about[i]!) - middle(i) - placed.card[size] / 2 } : placed));
}
