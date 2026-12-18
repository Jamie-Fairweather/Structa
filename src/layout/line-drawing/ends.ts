/**
 * Where lines meet their cards. Each side of a card has slots, grid points
 * along it where a line may end: across its top only where its landing is
 * clear of the badge and the tag, and away from every corner. A line ends
 * at one slot and runs straight out of the card from it before it may turn,
 * past the mark at its end. Ends on one side keep END_PITCH apart, unless
 * they share a mark: then they end at one slot, under one triangle or at one
 * diamond, as UML draws them.
 */
import type { Point } from "../../geometry";
import type { LayoutCard, LayoutLine, PlacedCard } from "../model";
import type { ReadingOrder } from "../reading-order";
import { CARD_CLEARANCE, CARD_GAP, COUNT_OFFSET, END_PITCH, END_RUN } from "../spacing";
import { DOWN, LEFT, RIGHT, UP, type Dir, type Grid } from "./grid";

export type Side = "top" | "right" | "bottom" | "left";
export const SIDES: readonly Side[] = ["top", "right", "bottom", "left"];

/** The way out of a card through each side. */
export const OUT: Readonly<Record<Side, Dir>> = { top: UP, right: RIGHT, bottom: DOWN, left: LEFT };

/** The way back into a card through each side. */
export const IN: Readonly<Record<Side, Dir>> = { top: DOWN, right: LEFT, bottom: UP, left: RIGHT };

export type End = "from" | "to";

/** How far from a corner of its box a line may end: past the card's rounded corner. */
const CORNER = 16;

/** What a slot costs for each px it's off the middle of its side, so lines meet sides near their middles when they can. */
const OFF_MIDDLE = 1 / 64;

/** A place a line can end on a card: a slot on one of its sides, and how the line leaves it. */
export interface Port {
  readonly card: number;
  readonly side: Side;
  /** Where along the side the slot is: x across the top or bottom, y down the left or right. */
  readonly at: number;
  /** Where the line meets the card's box. */
  readonly edge: Point;
  /** The grid point the line runs straight out to, first, and the grid points on the way there, from the card out. */
  readonly seed: number;
  readonly ray: readonly number[];
}

/** Lines whose ends meet one card with one mark: they end at one port, and a count there is drawn once. */
interface Group {
  readonly owner: string;
  readonly port: Port;
  /** The lines in it, by index, and the end of each that's in it. */
  readonly members: readonly { readonly line: number; readonly end: End }[];
}

/** How far a plain end, with no mark and no count, runs straight out of its card before it may turn. */
const PLAIN_RUN = 16;

/** One line end's options: a port, the grid point on its ray the line may first turn at, and what using it costs. */
export interface Option {
  readonly port: Port;
  readonly seed: number;
  readonly cost: number;
}

/**
 * The slots every card has, those lines have taken, and the ends lines
 * share. A line that holds the reading order leaves its earlier card on the
 * side facing on along the flow and meets its later card on the side facing
 * back, as ELK draws it; every other line may end on any side.
 */
export class LineEnds {
  private readonly slots = new Map<string, number[]>();
  private readonly ports = new Map<string, Port | null>();
  /** Taken slots on each side of each card: where along it, who took it, and how far it keeps other ends off. */
  private readonly taken = new Map<string, Map<number, { owner: string; spread: number }>>();
  private readonly groups = new Map<string, Group>();

  constructor(
    private readonly grid: Grid,
    private readonly cards: readonly PlacedCard<LayoutCard>[],
    private readonly lines: readonly LayoutLine[],
    private readonly order: ReadingOrder,
  ) {
    this.shareEnds();
  }

  /** The group line `i`'s end is in, if it shares it. */
  groupOf(i: number, end: End): Group | undefined {
    return this.groups.get(`${i} ${end}`);
  }

  /** Whether line `i` draws its count at `end`: a count at a shared end is drawn by the first line there only. */
  showsCount(i: number, end: End): boolean {
    const group = this.groupOf(i, end);
    return !group || group.members[0]!.line === i;
  }

  /** Who takes the slot at line `i`'s end: its group, or the end itself. */
  ownerOf(i: number, end: End): string {
    return this.groupOf(i, end)?.owner ?? `${i} ${end}`;
  }

  /** The sides line `i` may end on at `end`: all four, or one when it holds the reading order. */
  sidesOf(i: number, end: End): readonly Side[] {
    const kept = this.order.kept[i];
    if (!kept) return SIDES;
    const card = this.lines[i]![end];
    const down = this.order.direction === "down";
    if (card === kept.first) return [down ? "bottom" : "right"];
    return [down ? "top" : "left"];
  }

  /** Every port line `i` may still end at, at `end`, with what each costs. */
  options(i: number, end: End): Option[] {
    const group = this.groupOf(i, end);
    if (group) return [{ port: group.port, seed: group.port.seed, cost: 0 }];
    const line = this.lines[i]!;
    const card = line[end];
    const plain = !line.endMarks?.[end] && !line[`${end}Label`];
    return this.sidesOf(i, end).flatMap((side) =>
      this.slotsOf(card, side).flatMap((at) => {
        const port = this.portAt(card, side, at);
        if (!port || !this.isFree(port, i, end)) return [];
        const seed = plain ? this.plainSeed(port) : port.seed;
        return [{ port, seed, cost: Math.abs(at - this.middleOf(card, side)) * OFF_MIDDLE + port.ray.length }];
      }),
    );
  }

  /** The first grid point on a port's ray at least PLAIN_RUN from the card, or its seed when none is nearer. */
  private plainSeed(port: Port): number {
    const level = port.side === "top" || port.side === "bottom";
    return (
      port.ray.find((cell) => {
        const p = this.grid.pointOf(cell);
        return Math.abs(level ? p.y - port.edge.y : p.x - port.edge.x) >= PLAIN_RUN;
      }) ?? port.seed
    );
  }

  /** Whether line `i`'s end may take a port: no other end there, and none nearer than either of the two needs. */
  isFree(port: Port, i: number, end: End): boolean {
    return this.freeFor(port, this.ownerOf(i, end), this.spreadOf(i, end, port.side));
  }

  /** Takes a port for line `i`'s end. */
  take(port: Port, i: number, end: End): void {
    this.claim(port, this.ownerOf(i, end), this.spreadOf(i, end, port.side));
  }

  /**
   * How far line `i`'s end at `end` keeps other ends on that side from it:
   * END_PITCH, or with a count drawn there, far enough for the count beside
   * it to clear the mark on the next end.
   */
  private spreadOf(i: number, end: End, side: Side): number {
    const group = this.groupOf(i, end);
    const lines = group ? group.members.map(({ line }) => line) : [i];
    return Math.max(END_PITCH, ...lines.map((line) => countSpread(this.lines[line]!, end, side)));
  }

  private freeFor(port: Port, owner: string, spread: number): boolean {
    const taken = this.taken.get(`${port.card} ${port.side}`);
    if (!taken) return true;
    for (const [at, by] of taken) {
      if (by.owner === owner && at === port.at) continue;
      if (Math.abs(at - port.at) < Math.max(spread, by.spread)) return false;
    }
    return true;
  }

  private claim(port: Port, owner: string, spread: number): void {
    const key = `${port.card} ${port.side}`;
    const taken = this.taken.get(key) ?? new Map<number, { owner: string; spread: number }>();
    this.taken.set(key, taken);
    taken.set(port.at, { owner, spread });
  }

  /**
   * The slots on one side of a card, as places along it, in order: grid
   * lines that cross the stretch where lines may meet it.
   */
  slotsOf(card: number, side: Side): readonly number[] {
    const key = `${card} ${side}`;
    const known = this.slots.get(key);
    if (known) return known;
    const { card: c, x, y } = this.cards[card]!;
    const { landing } = c;
    const [from, to, origin] =
      side === "top"
        ? [x + Math.max(landing.left, CORNER), x + Math.min(landing.right, c.width - CORNER), this.grid.x0]
        : side === "bottom"
          ? [x + CORNER, x + c.width - CORNER, this.grid.x0]
          : [y + Math.max(landing.top, CORNER), y + Math.min(landing.bottom, c.height - CORNER), this.grid.y0];
    const { step } = this.grid;
    const slots: number[] = [];
    for (let at = origin + Math.ceil((from - origin) / step - 1e-9) * step; at <= to + 1e-9; at += step) slots.push(at);
    this.slots.set(key, slots);
    return slots;
  }

  /** The middle of a side, along it. */
  middleOf(card: number, side: Side): number {
    const { card: c, x, y } = this.cards[card]!;
    return side === "top" || side === "bottom" ? x + c.width / 2 : y + c.height / 2;
  }

  /**
   * The port at a slot, or none when no line can leave it: when another
   * card is right in front of it. Its line runs straight out to END_RUN
   * from the card, or less where another card comes nearer, but always to
   * at least the first grid point clear of the card.
   */
  portAt(card: number, side: Side, at: number): Port | undefined {
    const key = `${card} ${side} ${at}`;
    const known = this.ports.get(key);
    if (known !== undefined) return known ?? undefined;
    const port = this.buildPort(card, side, at);
    this.ports.set(key, port ?? null);
    return port;
  }

  private buildPort(card: number, side: Side, at: number): Port | undefined {
    const { grid } = this;
    const { card: c, x, y } = this.cards[card]!;
    const level = side === "top" || side === "bottom";
    const edge = side === "top" ? { x: at, y } : side === "bottom" ? { x: at, y: y + c.height } : side === "left" ? { x, y: at } : { x: x + c.width, y: at };
    const out = side === "top" || side === "left" ? -1 : 1;
    // Grid points straight out from the slot, from the first clear of the card.
    const first = edge[level ? "y" : "x"] + out * CARD_CLEARANCE;
    const origin = level ? grid.y0 : grid.x0;
    const startIndex = out < 0 ? Math.floor((first - origin) / grid.step + 1e-9) : Math.ceil((first - origin) / grid.step - 1e-9);
    const fixed = level ? grid.columnAt(at) : grid.rowAt(at);
    const ray: number[] = [];
    for (let k = startIndex; ; k += out) {
      const [i, j] = level ? [fixed, k] : [k, fixed];
      if (!grid.inside(i, j)) break;
      const cell = grid.cell(i, j);
      if (grid.blocked[cell]) break;
      ray.push(cell);
      const p = grid.pointOf(cell);
      if (Math.abs(level ? p.y - edge.y : p.x - edge.x) >= END_RUN) break;
    }
    if (ray.length === 0) return undefined;
    return { card, side, at, edge, seed: ray.at(-1)!, ray };
  }

  /**
   * Finds the ends lines share. Ends that meet one card with the same share
   * key share one port: lines into one parent meet it under one triangle,
   * and lines from one owner at one diamond. The port's side is the one the
   * lines that hold the reading order must use there, or else the one most
   * of the lines' other cards face, the first of them on a tie. The port is
   * the free slot on that side nearest the middle of the other cards, along
   * it. Ends with no slot free keep ends of their own.
   */
  private shareEnds(): void {
    const found = new Map<string, { card: number; members: { line: number; end: End; side: Side; forced: boolean }[] }>();
    this.lines.forEach((line, i) => {
      if (line.from === line.to) return;
      for (const end of ["from", "to"] as const) {
        const key = line.shareKeys?.[end];
        if (key === undefined) continue;
        const card = line[end];
        const sides = this.sidesOf(i, end);
        const forced = sides.length === 1;
        const side = forced ? sides[0]! : this.facing(card, line[end === "from" ? "to" : "from"]);
        const id = JSON.stringify([card, key]);
        const group = found.get(id) ?? { card, members: [] };
        found.set(id, group);
        group.members.push({ line: i, end, side, forced });
      }
    });
    for (const [id, { card, members }] of found) {
      if (members.length < 2) continue;
      const votes = new Map<Side, number>();
      for (const { side, forced } of members) votes.set(side, (votes.get(side) ?? 0) + (forced ? members.length : 1));
      const side = [...votes].reduce((best, vote) => (vote[1] > best[1] ? vote : best))[0];
      const owner = `shared ${id}`;
      // Only the first line shows a count here, so only its count needs room.
      const { line: first, end: firstEnd } = members[0]!;
      const spread = Math.max(END_PITCH, countSpread(this.lines[first]!, firstEnd, side));
      const others = members.map(({ line, end }) => this.lines[line]![end === "from" ? "to" : "from"]);
      const target = others.reduce((sum, o) => sum + this.middleOf(o, side), 0) / others.length;
      const ports = this.slotsOf(card, side)
        .map((at) => this.portAt(card, side, at))
        .filter((port): port is Port => port !== undefined && this.freeFor(port, owner, spread));
      const port = ports.sort((a, b) => Math.abs(a.at - target) - Math.abs(b.at - target) || a.at - b.at)[0];
      if (!port) continue;
      this.claim(port, owner, spread);
      const group: Group = { owner, port, members };
      for (const { line, end } of members) this.groups.set(`${line} ${end}`, group);
    }
  }

  /** The side of `card` facing `other`: the way their middles lie furthest apart, for the cards' sizes. */
  private facing(card: number, other: number): Side {
    const a = this.cards[card]!;
    const b = this.cards[other]!;
    const dx = b.x + b.card.width / 2 - (a.x + a.card.width / 2);
    const dy = b.y + b.card.height / 2 - (a.y + a.card.height / 2);
    const across = Math.abs(dx) / ((a.card.width + b.card.width) / 2 + CARD_GAP);
    const along = Math.abs(dy) / ((a.card.height + b.card.height) / 2 + CARD_GAP);
    if (along >= across) return dy < 0 ? "top" : "bottom";
    return dx < 0 ? "left" : "right";
  }
}

/** Half the widest mark at a line's end, across the line: a triangle's. */
const MARK_HALF = 7;

/**
 * How far an end on `side` with a count keeps the next end off, so that the
 * count beside it, on either side of the line, clears the mark on the next
 * end: 0 at an end without one.
 */
function countSpread(line: LayoutLine, end: End, side: Side): number {
  const count = line[`${end}Label`];
  if (!count) return 0;
  const across = side === "top" || side === "bottom" ? count.width : count.height;
  return COUNT_OFFSET.line + across + MARK_HALF + 1;
}
