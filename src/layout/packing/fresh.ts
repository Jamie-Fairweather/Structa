/**
 * A fresh start for packing, for when ELK's arrangement is far from a
 * screen's shape: the cards laid out again one at a time, in reading order,
 * within a set width across the flow (a height, going right).
 *
 * Each card goes as early along the flow as the cards before it allow, at
 * the place across the flow where it costs least: near the cards it's
 * joined to, in about the place ELK gave it across the flow, and growing
 * the picture least. A card that's wider than the set width only fits at
 * its start. A card no line keeps after another, such as a nightly job,
 * goes just before the earliest card it leads to, not at the very start,
 * so it stays near what it joins. Several widths are tried, and packing
 * settles whichever costs least from there.
 */
import type { Direction } from "../../input";
import { gapBetween, type Spot } from "./cost";
import { PLAIN_GAP, type Gap } from "./gaps";
import type { Rule } from "./squeeze";

/** What a fresh start is laid out from. */
export interface Fresh {
  /** The cards as ELK placed them: their sizes, and where they sit across the flow. */
  readonly spots: readonly Spot[];
  readonly links: readonly (readonly [number, number])[];
  readonly gapOf: (a: number, b: number) => Gap;
  readonly rules: readonly (readonly Rule[])[];
  readonly direction: Direction;
  /** Where the picture starts, left and top. */
  readonly left: number;
  readonly top: number;
}

/**
 * How wide across the flow each fresh start may be, as a share of the side
 * of a square that holds every card with its gaps round it.
 */
const WIDTHS = [0.9, 1.1, 1.3, 1.6, 2] as const;

/** How much a px away from its place across the flow in ELK's arrangement, scaled to the width, costs a card. */
const KEEP_ACROSS = 0.5;

/** How much each px that the picture grows, along or across, costs as a card is placed, per line. */
const GROWTH = 0.15;

/** With more cards than this placed, a card is only tried beside its own neighbours and this many others nearest its place. */
const MOST_ANCHORS = 40;

/** A card as the fresh start sees it: along and across the flow, rather than x and y. */
interface Laid {
  along: number;
  across: number;
  readonly alongSize: number;
  readonly acrossSize: number;
}

/**
 * The fresh starts, one for each width tried, each the cards' spots in the
 * order given. A card goes after the cards it's joined to that end before
 * where it may first start; `strict`, also after every card a line keeps
 * before it, even one pushed on past that, so no card sits beside one it
 * must come after.
 */
export function freshStarts(fresh: Fresh, strict = false): Spot[][] {
  const down = fresh.direction === "down";
  const laid = fresh.spots.map((s) => (down ? { along: s.y, across: s.x, alongSize: s.height, acrossSize: s.width } : { along: s.x, across: s.y, alongSize: s.width, acrossSize: s.height }));
  const gaps = (a: number, b: number) => {
    const gap = fresh.gapOf(a, b);
    return down ? { along: gap.y, across: gap.x } : { along: gap.x, across: gap.y };
  };
  const plain = down ? { along: PLAIN_GAP.y, across: PLAIN_GAP.x } : { along: PLAIN_GAP.x, across: PLAIN_GAP.y };
  const room = laid.reduce((sum, l) => sum + (l.alongSize + plain.along) * (l.acrossSize + plain.across), 0);
  const widest = Math.max(...laid.map((l) => l.acrossSize));
  const elkStart = Math.min(...laid.map((l) => l.across));
  const elkWidth = Math.max(...laid.map((l) => l.across + l.acrossSize)) - elkStart;
  const earliest = earliestStarts(laid, fresh.rules);
  const order = laid.map((_, i) => i).sort((a, b) => earliest[a]! - earliest[b]! || laid[a]!.across - laid[b]!.across || a - b);
  const neighbours = laid.map(() => [] as number[]);
  for (const [a, b] of fresh.links) {
    if (a === b) continue;
    neighbours[a]!.push(b);
    neighbours[b]!.push(a);
  }
  const widths = [...new Set(WIDTHS.map((share) => Math.max(widest, Math.round(Math.sqrt(room) * share))))];
  return widths.map((width) => {
    const rules = strict ? fresh.rules : laid.map(() => []);
    const placed = layOut({ laid, order, earliest, neighbours, rules, gaps, width, elkStart, elkWidth, weight: GROWTH * Math.max(1, fresh.links.length) });
    return placed.map((l, i) => {
      const spot = fresh.spots[i]!;
      const [x, y] = down ? [l.across, l.along] : [l.along, l.across];
      return { x: fresh.left + x, y: fresh.top + y, width: spot.width, height: spot.height };
    });
  });
}

/**
 * How early along the flow each card may start, from 0: after every card a
 * line keeps before it, its gap on. A card no line keeps after another
 * starts just before the earliest card it leads to, instead.
 */
function earliestStarts(laid: readonly Laid[], rules: readonly (readonly Rule[])[]): number[] {
  const start = laid.map(() => 0);
  // The lines kept along the flow never loop, so as many passes as cards settle every start.
  for (let pass = 0, changed = true; changed && pass < laid.length; pass++) {
    changed = false;
    rules.forEach((own, c) => {
      for (const { other, first, gap } of own) {
        if (first) continue;
        const at = start[other]! + laid[other]!.alongSize + gap;
        if (at > start[c]!) {
          start[c] = at;
          changed = true;
        }
      }
    });
  }
  return rules.map((own, c) => {
    if (own.some(({ first }) => !first)) return start[c]!;
    const next = own.filter(({ first }) => first).map(({ other, gap }) => start[other]! - gap - laid[c]!.alongSize);
    return next.length === 0 ? 0 : Math.max(0, Math.min(...next));
  });
}

interface LayOut {
  readonly laid: readonly Laid[];
  readonly order: readonly number[];
  readonly earliest: readonly number[];
  readonly neighbours: readonly (readonly number[])[];
  /** The lines kept along the flow whose earlier card always pushes its later card on: none, unless strict. */
  readonly rules: readonly (readonly Rule[])[];
  readonly gaps: (a: number, b: number) => { along: number; across: number };
  readonly width: number;
  readonly elkStart: number;
  readonly elkWidth: number;
  readonly weight: number;
}

/** The cards placed one at a time, in `order`, within `width` across the flow. */
function layOut({ laid, order, earliest, neighbours, rules, gaps, width, elkStart, elkWidth, weight }: LayOut): Laid[] {
  const out: Laid[] = laid.map((l) => ({ ...l }));
  const placed: number[] = [];
  const isPlaced = new Uint8Array(laid.length);
  let alongEnd = 0;
  for (const c of order) {
    const card = out[c]!;
    const target = ((laid[c]!.across - elkStart + laid[c]!.acrossSize / 2) / Math.max(1, elkWidth)) * width;
    const most = Math.max(0, width - card.acrossSize);
    const joined = neighbours[c]!.filter((o) => isPlaced[o]);
    const anchors =
      placed.length <= MOST_ANCHORS
        ? placed
        : [...joined, ...placed.filter((o) => !joined.includes(o)).sort((a, b) => Math.abs(out[a]!.across - target) - Math.abs(out[b]!.across - target) || a - b).slice(0, MOST_ANCHORS)];
    const tries = new Set<number>([0, most, Math.min(most, Math.max(0, target - card.acrossSize / 2))]);
    for (const o of anchors) {
      const other = out[o]!;
      const gap = gaps(c, o).across;
      for (const at of [other.across, other.across + other.acrossSize - card.acrossSize, other.across + (other.acrossSize - card.acrossSize) / 2, other.across + other.acrossSize + gap, other.across - card.acrossSize - gap]) {
        if (at >= 0 && at <= most) tries.add(at);
      }
    }
    let best: { cost: number; along: number; across: number } | undefined;
    for (const across of tries) {
      const along = firstFree(out, placed, c, across, earliestAfter(out, c, earliest[c]!, joined, rules[c]!, gaps), gaps);
      let cost = KEEP_ACROSS * Math.abs(across + card.acrossSize / 2 - target);
      for (const o of joined) cost += gapBetween(box(card, along, across), box(out[o]!, out[o]!.along, out[o]!.across));
      cost += weight * Math.max(0, along + card.alongSize - alongEnd);
      if (!best || cost < best.cost - 1e-6) best = { cost, along, across };
    }
    card.along = best!.along;
    card.across = best!.across;
    alongEnd = Math.max(alongEnd, card.along + card.alongSize);
    placed.push(c);
    isPlaced[c] = 1;
  }
  return out;
}

/**
 * How early card `c` may start: `from`, and its gap after each placed card
 * it's joined to that ends before it starts, or that a line keeps before
 * it, by `own`, its rules, wherever that card went.
 */
function earliestAfter(out: readonly Laid[], c: number, from: number, joined: readonly number[], own: readonly Rule[], gaps: LayOut["gaps"]): number {
  let at = from;
  for (const o of joined) {
    const other = out[o]!;
    // Only cards before it along the flow push it on; others it may sit beside.
    const kept = own.some((rule) => rule.other === o && !rule.first);
    if (kept || other.along + other.alongSize <= from) at = Math.max(at, other.along + other.alongSize + gaps(c, o).along);
  }
  return at;
}

/** The earliest place along the flow, from `from`, where card `c` at `across` keeps its gap from every placed card. */
function firstFree(out: readonly Laid[], placed: readonly number[], c: number, across: number, from: number, gaps: LayOut["gaps"]): number {
  const card = out[c]!;
  const blocks: [number, number][] = [];
  for (const o of placed) {
    const other = out[o]!;
    const gap = gaps(c, o);
    if (other.across >= across + card.acrossSize + gap.across || across >= other.across + other.acrossSize + gap.across) continue;
    blocks.push([other.along - gap.along - card.alongSize, other.along + other.alongSize + gap.along]);
  }
  blocks.sort((a, b) => a[0] - b[0]);
  let at = from;
  // Sorted by start, one pass moves past most blocks; a block passed over before `at` moved on may still hold it, so go round until none does.
  for (let again = true; again; ) {
    again = false;
    for (const [start, end] of blocks) {
      if (start < at - 1e-9 && at < end - 1e-9) {
        at = end;
        again = true;
      }
    }
  }
  return at;
}

/** A laid card's box in along-and-across terms, as a box for measuring gaps. */
function box(card: Laid, along: number, across: number): Spot {
  return { x: across, y: along, width: card.acrossSize, height: card.alongSize };
}
