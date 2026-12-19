/**
 * Keeping the reading order across area boxes. Areas are packed inside
 * out, each knowing only what's inside it (see `areas.ts`), but lines
 * along the flow can leave a box and come back into it, or run from one
 * box to another and back: a gate's box whose opening step leads into a
 * pond's box, whose last step leads back out to the gate's closing step,
 * must start before the pond's box and end after it. ELK, which lays out
 * each box's cards before the boxes round them, turns one of those lines
 * round. Packing keeps them all running with the flow, three ways:
 *
 * - where lines through cards outside an area put two of its cards in
 *   order, they're kept in order inside it too, as a line between them
 *   would be (see `throughOutside`);
 * - things packed at one level that lead to each other both ways, such as
 *   the gate's box and the pond's, go side by side across the flow, as one
 *   row (see `inRows`), and an area that goes in a row is packed narrow
 *   across the flow, as it comes out long along it anyway (see `inARow`);
 * - and once every level is packed, cards are moved on along the flow,
 *   never back, until every line along the flow runs with it, each box
 *   growing round its cards and moving on what it then comes too near
 *   (see `inFlowOrder`). Without the first two, that could go on for ever.
 *
 * A diagram with no such lines has nothing to keep this way, and packs
 * just as it would without them.
 */
import type { Point } from "../../geometry";
import type { AreaBoxes } from "../areas";
import { EDGES, LEEWAY, noteOwners, onFlowEnds } from "../hints";
import type { LayoutArea, LayoutCard, LayoutLine, PlacedCard } from "../model";
import { rootsOf } from "../next-to";
import { alongFlow, type Ordered, type ReadingOrder } from "../reading-order";
import type { Spot } from "./cost";
import { labelGaps, plainGap } from "./gaps";

/**
 * The cards each card leads to along the lines the reading order keeps,
 * at any distance, by the card's place in the list. Those lines never go
 * round in a loop.
 */
export function reachAlong(cardCount: number, order: ReadingOrder): ReadonlySet<number>[] {
  const next = Array.from({ length: cardCount }, () => [] as number[]);
  for (const o of order.kept) if (o) next[o.first]!.push(o.then);
  return next.map((_, from) => {
    const seen = new Set<number>();
    const stack = [from];
    for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
      for (const n of next[at]!) {
        if (seen.has(n)) continue;
        seen.add(n);
        stack.push(n);
      }
    }
    return seen;
  });
}

/** One thing packed at a level, as rows see it: its size and the cards it holds, with where in it each sits. */
export interface Holder {
  readonly width: number;
  readonly height: number;
  readonly holds: ReadonlyMap<number, Point>;
}

/** One thing packed at a level, where ELK put it. */
type Held = PlacedCard<Holder>;

/**
 * The things packed at one level, with each set that lead to each other
 * both ways, through the cards they hold, put side by side across the
 * flow as one row: at the start of the earliest of them along the flow, in
 * the order ELK put them across it, each `gap` from the next. Lines along
 * the flow between them can't all hold with one before another, so they
 * hold once the row's cards are moved on along the flow (see
 * `inFlowOrder`). `row` makes a row from its size and the cards it holds;
 * each row takes the place in the list of the first thing in it.
 */
export function inRows<H extends Holder>(
  items: readonly PlacedCard<H>[],
  reach: readonly ReadonlySet<number>[],
  direction: "down" | "right",
  gap: number,
  row: (size: { width: number; height: number }, holds: ReadonlyMap<number, Point>) => H,
): PlacedCard<H>[] {
  const groups = mutualGroups(
    items.map(({ card }) => [...card.holds.keys()]),
    reach,
  );
  if (groups.every((group) => group.length === 1)) return [...items];
  const down = direction === "down";
  const groupOf = new Map(groups.flatMap((group) => group.map((i) => [i, group] as const)));
  return items.flatMap((item, i): PlacedCard<H>[] => {
    const group = groupOf.get(i)!;
    if (group.length === 1) return [item];
    if (group[0] !== i) return [];
    const across = (t: Held) => (down ? t.x : t.y);
    const along = (t: Held) => (down ? t.y : t.x);
    const members = [...group].sort((a, b) => across(items[a]!) - across(items[b]!) || a - b).map((m) => items[m]!);
    const holds = new Map<number, Point>();
    let at = 0;
    let deep = 0;
    for (const member of members) {
      const [acrossSize, alongSize] = down ? [member.card.width, member.card.height] : [member.card.height, member.card.width];
      for (const [c, p] of member.card.holds) holds.set(c, down ? { x: at + p.x, y: p.y } : { x: p.x, y: at + p.y });
      at += acrossSize + gap;
      deep = Math.max(deep, alongSize);
    }
    const size = down ? { width: at - gap, height: deep } : { width: deep, height: at - gap };
    const start = { across: Math.min(...members.map(across)), along: Math.min(...members.map(along)) };
    return [{ card: row(size, holds), ...(down ? { x: start.across, y: start.along } : { x: start.along, y: start.across }) }];
  });
}

/**
 * The areas that go in a row at their own level (see `inRows`), by their
 * places in the list: once every level is packed, their cards are moved
 * on along the flow to keep the lines between them in order, so their
 * boxes come out longer along the flow than they're packed.
 */
export function inARow<A extends LayoutArea>(boxes: AreaBoxes<A>, reach: readonly ReadonlySet<number>[]): Set<number> {
  const rowed = new Set<number>();
  for (const { cards, areas } of [boxes.top, ...boxes.inside]) {
    const things = [...cards.map((c) => [c]), ...areas.map((a) => boxes.cardsWithin(a))];
    for (const group of mutualGroups(things, reach)) if (group.length > 1) for (const i of group) if (i >= cards.length) rowed.add(areas[i - cards.length]!);
  }
  return rowed;
}

/**
 * Things packed at one level, each as the cards it holds, by their places
 * in the list, grouped so that each group holds those that lead to each
 * other both ways, through those cards: one group for each, each in order,
 * the groups in the order of their first.
 */
function mutualGroups(items: readonly (readonly number[])[], reach: readonly ReadonlySet<number>[]): number[][] {
  const itemOf = new Map<number, number>();
  items.forEach((held, i) => {
    for (const c of held) itemOf.set(c, i);
  });
  const next = items.map((held, i) => {
    const to = new Set<number>();
    for (const c of held) for (const r of reach[c]!) if (itemOf.has(r) && itemOf.get(r) !== i) to.add(itemOf.get(r)!);
    return [...to].sort((a, b) => a - b);
  });
  const reaches = items.map((_, from) => {
    const seen = new Set<number>([from]);
    const stack = [from];
    for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
      for (const n of next[at]!) {
        if (seen.has(n)) continue;
        seen.add(n);
        stack.push(n);
      }
    }
    return seen;
  });
  const grouped = new Set<number>();
  return items.flatMap((_, i) => {
    if (grouped.has(i)) return [];
    const group = items.flatMap((_, j) => (j === i || (reaches[i]!.has(j) && reaches[j]!.has(i)) ? [j] : []));
    for (const j of group) grouped.add(j);
    return [group];
  });
}

/**
 * The orders to keep between the things packed at one level that lines
 * through cards outside the level's area put in order, by their places in
 * `items`: two of its cards, in different things, where the first leads
 * to the second only through cards outside the area. The lines inside it
 * keep every other such order. Each is kept as a line between those two
 * cards would be: for things that hold several cards, the two things may
 * come as much nearer as the cards sit inside them (see `Ordered`). None
 * at the top level, which every card is in.
 */
export function throughOutside(
  items: readonly Held[],
  sizes: readonly { readonly width: number; readonly height: number }[],
  reach: readonly ReadonlySet<number>[],
  order: ReadingOrder,
  top: boolean,
): Ordered[] {
  if (top) return [];
  const down = order.direction === "down";
  const itemOf = new Map<number, number>();
  items.forEach(({ card }, i) => {
    for (const c of card.holds.keys()) itemOf.set(c, i);
  });
  // The lines kept between the area's own cards.
  const next = new Map<number, number[]>();
  for (const o of order.kept) if (o && itemOf.has(o.first) && itemOf.has(o.then)) next.set(o.first, [...(next.get(o.first) ?? []), o.then]);
  const reachInside = (from: number) => {
    const seen = new Set<number>();
    const stack = [from];
    for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
      for (const n of next.get(at) ?? []) {
        if (seen.has(n)) continue;
        seen.add(n);
        stack.push(n);
      }
    }
    return seen;
  };
  /** Where card `c` starts and ends along the flow inside its thing, and how long the thing is. */
  const alongOf = (c: number) => {
    const { card } = items[itemOf.get(c)!]!;
    const at = card.holds.get(c)!;
    const start = down ? at.y : at.x;
    return { start, end: start + (down ? sizes[c]!.height : sizes[c]!.width), size: down ? card.height : card.width };
  };
  const found: Ordered[] = [];
  for (const [first, i] of itemOf) {
    const outside = [...reach[first]!].filter((then) => itemOf.has(then) && itemOf.get(then) !== i);
    if (outside.length === 0) continue;
    const inside = reachInside(first);
    for (const then of outside) {
      if (inside.has(then)) continue;
      const [a, b] = [alongOf(first), alongOf(then)];
      const inset = a.size - a.end + b.start;
      found.push({ first: i, then: itemOf.get(then)!, ...(inset > 0 ? { inset } : {}) });
    }
  }
  return found;
}

/** What `inFlowOrder` works on. */
export interface FlowOrder<A extends LayoutArea> {
  readonly cards: readonly LayoutCard[];
  readonly lines: readonly LayoutLine[];
  readonly order: ReadingOrder;
  readonly boxes: AreaBoxes<A>;
  readonly reach: readonly ReadonlySet<number>[];
}

/** A thing packed at some level, as `inFlowOrder` moves it: a block of cards that move as one, or an area's box. */
type Thing = { readonly unit: number } | { readonly area: number };

/** One order to keep along the flow: `after`'s `afterSide` at least `gap` past `before`'s `beforeSide`, by moving `move` on. */
interface Keep {
  readonly before: Thing | { readonly card: number };
  readonly beforeSide: "start" | "end";
  readonly after: Thing | { readonly card: number };
  readonly afterSide: "start" | "end";
  readonly gap: number;
  readonly move: Thing;
}

/**
 * Moves the cards at `spots` on along the flow, never back, until every
 * line the reading order keeps runs with it, its later card at least its
 * gap past its earlier one. Each card moves with the notes about it and
 * the cards next to it, as one block. Everything packed at one level
 * keeps clear of what it's beside along the flow, in its order, or with
 * lines leading from one to the other, in theirs; and a card placed at
 * the edge the flow starts or ends at stays there. A box grows round its
 * cards as they move. Nothing moves when every line already runs with the
 * flow, and nothing changes across the flow.
 *
 * Whether every line runs with the flow in the end: not when two things
 * at one level that lead to each other both ways are in each other's way
 * along the flow, which rows keep from happening (see `inRows`). Then the
 * cards are left where they were.
 */
export function inFlowOrder<A extends LayoutArea>(spots: Spot[], { cards, lines, order, boxes, reach }: FlowOrder<A>): boolean {
  const kept = order.kept.filter((o): o is Ordered => o !== undefined);
  const down = order.direction === "down";
  const [along, alongSize, across, acrossSize] = down ? (["y", "height", "x", "width"] as const) : (["x", "width", "y", "height"] as const);
  const cardSpan = (c: number) => ({ start: spots[c]![along], end: spots[c]![along] + spots[c]![alongSize] });
  if (kept.every(({ first, then }) => cardSpan(first).end <= cardSpan(then).start + LEEWAY)) return true;

  // Each card's block: the card the notes about it, and the cards next to it, are packed round.
  const owners = noteOwners(cards, lines);
  const roots = rootsOf(cards.map((card) => card.nextTo));
  const unitOf = cards.map((_, c) => roots[owners[c] ?? c]!);
  const unitCards = new Map<number, number[]>();
  cards.forEach((_, c) => unitCards.set(unitOf[c]!, [...(unitCards.get(unitOf[c]!) ?? []), c]));
  const cardsOf = (thing: Thing) => ("unit" in thing ? unitCards.get(thing.unit)! : boxes.cardsWithin(thing.area));

  const placed = (): PlacedCard<{ width: number; height: number }>[] => spots.map(({ x, y, width, height }) => ({ card: { width, height }, x, y }));
  let areaBoxes = boxes.round(placed());
  const span = (ref: Keep["before"]): { start: number; end: number } => {
    if ("card" in ref) return cardSpan(ref.card);
    if ("area" in ref) return alongFlow(areaBoxes[ref.area]!, order.direction);
    const spans = unitCards.get(ref.unit)!.map(cardSpan);
    return { start: Math.min(...spans.map((s) => s.start)), end: Math.max(...spans.map((s) => s.end)) };
  };
  const acrossOf = (thing: Thing): { start: number; end: number } => {
    const boxesOf = "area" in thing ? [areaBoxes[thing.area]!] : cardsOf(thing).map((c) => spots[c]!);
    return { start: Math.min(...boxesOf.map((b) => b[across])), end: Math.max(...boxesOf.map((b) => b[across] + b[acrossSize])) };
  };

  const plain = plainGap(lines);
  const [gapAlong, gapAcross] = down ? [plain.y, plain.x] : [plain.x, plain.y];
  const gaps = labelGaps(lines, cards.length, plain);
  /** The gap to keep between two things beside each other: `wanted`, or less where they're already in order nearer than that. */
  const keepGap = (wanted: number, now: number) => (now >= 0 ? Math.min(wanted, now) : wanted);
  const keeps: Keep[] = kept.map(({ first, then }) => {
    const gap = (gaps[first]!.get(then) ?? plain)[along];
    return { before: { card: first }, beforeSide: "end", after: { card: then }, afterSide: "start", gap, move: { unit: unitOf[then]! } };
  });
  const leads = (a: Thing, b: Thing) => cardsOf(a).some((c) => cardsOf(b).some((d) => reach[c]!.has(d)));
  for (const content of [boxes.top, ...boxes.inside]) {
    const things: Thing[] = [...new Set(content.cards.map((c) => unitOf[c]!))].map((unit) => ({ unit }));
    things.push(...content.areas.map((area) => ({ area })));
    for (let i = 0; i < things.length; i++) {
      for (let j = i + 1; j < things.length; j++) {
        const [a, b] = [things[i]!, things[j]!];
        const [acrossA, acrossB] = [acrossOf(a), acrossOf(b)];
        if (acrossA.start >= acrossB.end + gapAcross || acrossB.start >= acrossA.end + gapAcross) continue;
        const [ab, ba] = [leads(a, b), leads(b, a)];
        if (ab && ba) return false;
        const aFirst = ab || (!ba && (span(a).start < span(b).start || (span(a).start === span(b).start && i < j)));
        const [before, after] = aFirst ? [a, b] : [b, a];
        keeps.push({ before, beforeSide: "end", after, afterSide: "start", gap: keepGap(gapAlong, span(after).start - span(before).end), move: after });
      }
    }
    // A card placed at the edge the flow starts or ends at stays at least as far that way as everything beside it in its frame.
    for (const c of content.cards) {
      const place = cards[c]!.place;
      if (place === undefined || unitOf[c] !== c || !onFlowEnds(EDGES[place], order.direction)) continue;
      const own: Thing = { unit: c };
      for (const other of things) {
        if ("unit" in other && other.unit === c) continue;
        keeps.push(EDGES[place].far ? { before: other, beforeSide: "end", after: own, afterSide: "end", gap: 0, move: own } : { before: own, beforeSide: "start", after: other, afterSide: "start", gap: 0, move: other });
      }
    }
  }

  const was = spots.map(({ x, y }) => ({ x, y }));
  const rounds = 2 * (cards.length + boxes.areas.length) + 4;
  for (let round = 0; round < rounds; round++) {
    let moved = false;
    for (const { before, beforeSide, after, afterSide, gap, move } of keeps) {
      const by = span(before)[beforeSide] + gap - span(after)[afterSide];
      if (by <= LEEWAY) continue;
      for (const c of cardsOf(move)) spots[c]![along] += by;
      moved = true;
    }
    if (!moved) return true;
    areaBoxes = boxes.round(placed());
  }
  was.forEach(({ x, y }, c) => Object.assign(spots[c]!, { x, y }));
  return false;
}
