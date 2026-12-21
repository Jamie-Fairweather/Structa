/**
 * Where lines meet their cards. Each side of a card has slots, grid points
 * along it where a line may end: across its top only where its landing is
 * clear of the badge and the tag, and away from every corner. A line ends
 * at one slot and runs straight out of the card from it before it may turn,
 * past the mark at its end, and past the count beside it. Ends on one side
 * keep END_PITCH apart, unless they share a mark: then they end at one slot,
 * under one triangle or at one diamond, as UML draws them.
 */
import type { Point } from "../../geometry";
import type { LayoutCard, LayoutLine, PlacedCard } from "../model";
import type { ReadingOrder } from "../reading-order";
import { CARD_CLEARANCE, CARD_GAP, COUNT_OFFSET, END_PITCH, END_RUN, LABEL_MARGIN } from "../spacing";
import { tableRun } from "../tables";
import { tablePoints, type TablePoint } from "./columns";
import { DOWN, LEFT, RIGHT, UP, type Dir, type Grid } from "./grid";
import { offOutline, pointed } from "./outlines";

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

/**
 * What a slot costs for each px the card's outline there is further in, or
 * less far, than at the side's middle: a line meets a diamond at its
 * corner, and a pill at its round end, rather than on a slant, unless that
 * costs it bends.
 */
const OFF_OUTLINE = 1;

/**
 * What ending on a side along the flow costs a line marked as running back
 * against it (see `ReadingOrder`), as grid steps of line: two bends' worth,
 * so it runs round the side of its cards, clear of the lines along the
 * flow, unless that's much longer.
 */
const BACK_ALONG = 24;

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
  /** The clear grid points further straight out past the seed, up to MOST_RUN from the card, for an end that runs further. */
  readonly beyond: readonly number[];
}

/** A taken slot: who took it, how far it keeps other ends off, and whether its end is plain, with no mark and no count. */
interface Taken {
  readonly owner: string;
  readonly spread: number;
  readonly plain: boolean;
}

/** Lines whose ends meet one card with one mark: they end at one port, and a count there is drawn once. */
export interface Group {
  readonly owner: string;
  readonly port: Port;
  /** The lines in it, by index, and the end of each that's in it. */
  readonly members: readonly { readonly line: number; readonly end: End }[];
  /** How much further its lines run straight out than their ends need: a table point's stagger (see `columns.ts`). */
  readonly stagger?: number;
}

/** How far a plain end, with no mark and no count, runs straight out of its card before it may turn. */
const PLAIN_RUN = 16;

/** How far apart two plain ends may be on a side that's full at END_PITCH apart: one grid step. */
const CLOSE_PITCH = 8;

/** The furthest an end runs straight out of its card before it may turn: far enough for any count beside it. */
const MOST_RUN = 96;

/** One line end's options: a port, the grid point on its ray the line may first turn at, and what using it costs. */
export interface Option {
  readonly port: Port;
  readonly seed: number;
  readonly cost: number;
}

/**
 * The sides across the flow, where a line that holds the reading order may
 * end when the side it would use is full: the cards' places already keep
 * the order.
 */
const ACROSS: Readonly<Record<"down" | "right", readonly Side[]>> = { down: ["right", "left"], right: ["bottom", "top"] };

/**
 * The slots every card has, those lines have taken, and the ends lines
 * share. A line that holds the reading order leaves its earlier card on the
 * side facing on along the flow and meets its later card on the side facing
 * back, as ELK draws it, or across the flow when that side is full; every
 * other line may end on any side. A line between tables ends where
 * `columns.ts` says, at its rows or its header.
 */
export class LineEnds {
  private readonly slots = new Map<string, number[]>();
  private readonly ports = new Map<string, Port | null>();
  /** Taken slots on each side of each card: where along it, who took it, and how far it keeps other ends off. */
  private readonly taken = new Map<string, Map<number, Taken>>();
  private readonly groups = new Map<string, Group>();
  /** Where lines between tables meet them. */
  readonly tablePoints: readonly TablePoint[];
  /** How far off its outline at the middle each slot's outline is, by the card, the side and the slot. */
  private readonly depths = new Map<string, number>();

  constructor(
    private readonly grid: Grid,
    private readonly cards: readonly PlacedCard<LayoutCard>[],
    private readonly lines: readonly LayoutLine[],
    private readonly order: ReadingOrder,
    fit = false,
  ) {
    this.tablePoints = tablePoints(cards, lines, grid, fit);
    this.fixTableEnds();
    this.shareEnds();
  }

  /** The group line `i`'s end is in, if it shares it. */
  groupOf(i: number, end: End): Group | undefined {
    return this.groups.get(`${i} ${end}`);
  }

  /** Every group of lines that share an end. */
  everyGroup(): Group[] {
    return [...new Set(this.groups.values())];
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

  /**
   * The sides line `i` may end on at `end`: all four, or one when it holds
   * the reading order, the one facing on along the flow or back; or, at a
   * card whose outline doesn't fill its box, such as a diamond, that one
   * and the two across the flow.
   */
  sidesOf(i: number, end: End): readonly Side[] {
    const kept = this.order.kept[i];
    if (!kept) return SIDES;
    const card = this.lines[i]![end];
    const down = this.order.direction === "down";
    const along: Side = card === kept.first ? (down ? "bottom" : "right") : down ? "top" : "left";
    // A diamond's corners across the flow are as good a way in or out as the one along it.
    return pointed(this.cards[card]!.card) ? [along, ...ACROSS[this.order.direction]] : [along];
  }

  /**
   * Every port line `i` may still end at, at `end`, with what each costs:
   * on the sides it may use. A line that holds the reading order, when its
   * one side is full, may end there CLOSE_PITCH from other plain ends if
   * it's plain too, and else on the sides across the flow. A line coming
   * back against the flow into a card whose outline doesn't fill its box,
   * such as a diamond, meets it only at a corner across the flow, while
   * one is free.
   */
  options(i: number, end: End): Option[] {
    const group = this.groupOf(i, end);
    if (group) {
      // Lines share an end only where they're drawn alike, but at a table's row their crow's feet may differ.
      const run = Math.max(END_RUN, ...group.members.map(({ line, end }) => runOf(this.lines[line]!, end, group.port.side))) + (group.stagger ?? 0);
      return [{ port: group.port, seed: this.seedAt(group.port, run), cost: 0 }];
    }
    const line = this.lines[i]!;
    // A line between tables ends at its own points only.
    if (line.ports) return [];
    const card = line[end];
    const on = (sides: readonly Side[], close = false) =>
      sides.flatMap((side) =>
        this.slotsOf(card, side).flatMap((at) => {
          const port = this.portAt(card, side, at);
          if (!port || !this.isFree(port, i, end, close)) return [];
          const seed = this.seedAt(port, runOf(line, end, side));
          const back = this.order.back?.[i] && !ACROSS[this.order.direction].includes(side) ? BACK_ALONG : 0;
          return [{ port, seed, cost: this.slotCost(card, side, at) + back + port.ray.length }];
        }),
      );
    if (this.order.back?.[i] && end === "to" && pointed(this.cards[card]!.card)) {
      // A line back into a diamond meets it at a corner across the flow, clear of the corners the flow comes in
      // and goes on at, whenever one's free; anywhere else only when neither is.
      const corners = on(ACROSS[this.order.direction]).filter(({ port }) => this.offOutlineAt(card, port.side, port.at) < 1e-6);
      return corners.length > 0 ? corners : on(SIDES);
    }
    const sides = this.sidesOf(i, end);
    const options = on(sides);
    if (options.length > 0 || !this.order.kept[i]) return options;
    const closer = this.isPlain(i, end) ? on(sides, true) : [];
    return closer.length > 0 ? closer : on(ACROSS[this.order.direction]);
  }

  /** Whether line `i`'s end at `end` is plain: no mark and no count there, and not shared. */
  private isPlain(i: number, end: End): boolean {
    const line = this.lines[i]!;
    return !this.groupOf(i, end) && !line.endMarks?.[end] && !line[`${end}Label`];
  }

  /**
   * The first grid point straight out of a port at least `run` from the
   * card, or the furthest clear one when none is that far: where a line
   * ending there may first turn.
   */
  private seedAt(port: Port, run: number): number {
    const level = port.side === "top" || port.side === "bottom";
    const far = (cell: number) => {
      const p = this.grid.pointOf(cell);
      return Math.abs(level ? p.y - port.edge.y : p.x - port.edge.x) >= run;
    };
    return port.ray.find(far) ?? port.beyond.find(far) ?? port.beyond.at(-1) ?? port.seed;
  }

  /**
   * Whether line `i`'s end may take a port: no other end there, and none
   * nearer than either of the two needs, or, when `close` and both are
   * plain, than CLOSE_PITCH.
   */
  isFree(port: Port, i: number, end: End, close = false): boolean {
    const plain = this.isPlain(i, end);
    return this.freeFor(port, { owner: this.ownerOf(i, end), spread: this.spreadOf(i, end, port.side), plain }, close && plain);
  }

  /** Takes a port for line `i`'s end. */
  take(port: Port, i: number, end: End): void {
    this.claim(port, { owner: this.ownerOf(i, end), spread: this.spreadOf(i, end, port.side), plain: this.isPlain(i, end) });
  }

  /**
   * Takes every slot between the two ends of line `i`, a loop, on their
   * side of its card: no other line ends inside the loop, where it would
   * have to cross it on its way out.
   */
  takeBetween(from: Port, to: Port, i: number): void {
    for (const at of this.slotsOf(from.card, from.side)) {
      if (at > Math.min(from.at, to.at) && at < Math.max(from.at, to.at)) this.claim({ ...from, at }, { owner: `${i} loop`, spread: END_PITCH, plain: false });
    }
  }

  /** Whether no end is taken between two ports on one side of a card. */
  noneBetween(from: Port, to: Port): boolean {
    const taken = this.taken.get(`${from.card} ${from.side}`);
    return !taken || [...taken.keys()].every((at) => at <= Math.min(from.at, to.at) || at >= Math.max(from.at, to.at));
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

  private freeFor(port: Port, end: Taken, close = false): boolean {
    const taken = this.taken.get(`${port.card} ${port.side}`);
    if (!taken) return true;
    for (const [at, by] of taken) {
      if (by.owner === end.owner && at === port.at) continue;
      const apart = close && by.plain ? CLOSE_PITCH : Math.max(end.spread, by.spread);
      if (Math.abs(at - port.at) < apart) return false;
    }
    return true;
  }

  private claim(port: Port, end: Taken): void {
    const key = `${port.card} ${port.side}`;
    const taken = this.taken.get(key) ?? new Map<number, Taken>();
    this.taken.set(key, taken);
    taken.set(port.at, end);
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

  /** What ending at a slot costs, before the line's run out of it: how far it is off its side's middle, and off its outline's furthest out. */
  slotCost(card: number, side: Side, at: number): number {
    return Math.abs(at - this.middleOf(card, side)) * OFF_MIDDLE + this.offOutlineAt(card, side, at) * OFF_OUTLINE;
  }

  /** How much further in, or less far, a card's outline is at a slot than at the middle of its side (see `outlines.ts`). */
  private offOutlineAt(card: number, side: Side, at: number): number {
    const key = `${card} ${side} ${at}`;
    const known = this.depths.get(key);
    if (known !== undefined) return known;
    const { card: c, x, y } = this.cards[card]!;
    const start = side === "top" || side === "bottom" ? x : y;
    const off = offOutline(c, side, at - start);
    this.depths.set(key, off);
    return off;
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
    const beyond: number[] = [];
    for (let k = startIndex, run = 0; run < MOST_RUN; k += out) {
      const [i, j] = level ? [fixed, k] : [k, fixed];
      if (!grid.inside(i, j)) break;
      const cell = grid.cell(i, j);
      if (grid.blocked[cell]) break;
      (run >= END_RUN ? beyond : ray).push(cell);
      const p = grid.pointOf(cell);
      run = Math.abs(level ? p.y - edge.y : p.x - edge.x);
    }
    if (ray.length === 0) return undefined;
    return { card, side, at, edge, seed: ray.at(-1)!, ray, beyond };
  }

  /**
   * Gives the ends of lines between tables their points, each a group of
   * its own, shared by the ends there: its port on the grid line it's
   * routed on. An end whose point has no way out keeps no port.
   */
  private fixTableEnds(): void {
    for (const { card, side, gridY, members, stagger } of this.tablePoints) {
      const port = this.portAt(card, side, gridY);
      if (!port) continue;
      const owner = `table ${card} ${side} ${gridY}`;
      this.claim(port, { owner, spread: END_PITCH, plain: false });
      const group: Group = { owner, port, members, stagger };
      for (const { line, end } of members) this.groups.set(`${line} ${end}`, group);
    }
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
        .filter((port): port is Port => port !== undefined && this.freeFor(port, { owner, spread, plain: false }));
      const port = ports.sort((a, b) => Math.abs(a.at - target) - Math.abs(b.at - target) || a.at - b.at)[0];
      if (!port) continue;
      this.claim(port, { owner, spread, plain: false });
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

/**
 * How far a line's end at `end`, on `side`, runs straight out of its card
 * before it may turn: a plain end PLAIN_RUN, one with a mark END_RUN, and
 * one with a count past the count, so that the count sits beside that run,
 * clear of the line wherever it turns. One between tables runs past its
 * crow's foot (see `columns.ts`).
 */
function runOf(line: LayoutLine, end: End, side: Side): number {
  if (line.ports) return tableRun(line, end);
  const count = line[`${end}Label`];
  if (count) {
    const along = side === "top" || side === "bottom" ? count.height : count.width;
    return Math.max(END_RUN, COUNT_OFFSET.card + count.clear + along + LABEL_MARGIN);
  }
  return line.endMarks?.[end] ? END_RUN : PLAIN_RUN;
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
