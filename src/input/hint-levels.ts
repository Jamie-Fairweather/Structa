/**
 * The levels along the flow that placement hints are weighed against, as
 * validation and layout both reason about them (see `FlowLevels`): the
 * lines along the flow, the cards placed at the edges the flow starts and
 * ends at, the hints themselves, and with area boxes, the boxes.
 *
 * With area boxes, each area's box is packed first, inside out, as one
 * block, knowing only what's inside it. A line from outside a box comes
 * into it at one of its cards, and a line out of it leaves from one. The
 * box can stretch to put the card a line comes into it at as far after
 * the card one leaves it from as the lines and hints outside it need,
 * unless something inside it puts the first at or before the second (a
 * line, a hint, or a card placed at the edge of an area in it): then the
 * box keeps that order, which the levels already hold. Packing knows only
 * what's inside the box, so the layout adds a step between two such cards
 * wherever the levels outside need them further apart than what's inside
 * puts them (see `steps`). So a box never comes between two cards the
 * lines and hints let sit next to each other.
 *
 * One line of every loop runs back against the flow, and which one is up
 * to the layout, so lines round a loop don't count: neither round a loop
 * of cards, nor with area boxes round a loop of blocks in one frame, as
 * when two boxes are joined both ways. ELK breaks such loops itself; where
 * hints are given with area boxes, the layout breaks them instead, turning
 * round the lines that would break a hint (see `settle`).
 *
 * Validation weighs the hints with these levels, and the layout plans from
 * them which lines to turn round and which steps to keep (see
 * `hintsInBoxes` in `layout/hints.ts`), so the two always agree.
 */
import type { Direction, Side } from "./definitions";
import { FlowLevels, type LevelHint, type Reason, type Weigh } from "./flow-levels";

export type { LevelHint, Weigh };

/**
 * Each card's areas, by their ids, outermost first, from the `areas` and
 * the area each card names: none for a card in no area, or whose area
 * names nothing. Should the areas' parents go round in a loop, which
 * validation refuses, a chain stops where it comes back round.
 */
export function areaChains(areas: readonly { readonly id?: string; readonly parent?: string }[], cardAreas: readonly (string | undefined)[]): string[][] {
  const parents = new Map<string, string | undefined>();
  for (const { id, parent } of areas) if (typeof id === "string" && !parents.has(id)) parents.set(id, parent);
  return cardAreas.map((area) => {
    const chain: string[] = [];
    for (let a = area; a !== undefined && parents.has(a) && !chain.includes(a); a = parents.get(a)) chain.unshift(a);
    return chain;
  });
}

/**
 * How many levels after the card it's next to a hint on `side` puts a
 * card, going `direction`: one after below or right of it along the flow,
 * one before above or left of it, and level with it across the flow.
 */
export function riseOf(side: Side, direction: Direction): number {
  const along = direction === "down" ? side === "above" || side === "below" : side === "left" || side === "right";
  return along ? (side === "below" || side === "right" ? 1 : -1) : 0;
}

/** A line along the flow, by its index among the edges: the card that comes first, and the one after it. */
export interface OrderedLine {
  readonly k: number;
  readonly first: number;
  readonly then: number;
}

/** What the levels are worked out from. */
export interface Flow {
  readonly direction: Direction;
  /**
   * With area boxes, each card's areas, by their ids, outermost first, by
   * the card's place in the list: none for a card in no area, nor for any
   * card without boxes.
   */
  readonly chains: readonly (readonly string[])[];
  /** The lines along the flow, a line from a card to itself left out. */
  readonly lines: readonly OrderedLine[];
}

/**
 * How a line along the flow is weighed: kept in order; round a loop of
 * cards; or round a loop of blocks in its frame, such as two area boxes
 * joined both ways. Only the first counts.
 */
export type LineKind = "kept" | "loop" | "blocks";

/** A card placed at the edge the flow starts or ends at, and the area whose box it's at the edge of, with area boxes. */
export interface PlacedOnFlow {
  readonly card: number;
  readonly atStart: boolean;
  readonly area: string | undefined;
}

/**
 * Two cards in an area's box that the layout puts `rise` levels or more
 * apart along the flow, `first` first, though nothing inside the box asks
 * for that (see `HintLevels.steps`); and with a way to weigh the steps
 * between cards, how far apart that puts their starts, at least, which is
 * none should the steps go round further along that way.
 */
export interface BoxStep {
  readonly first: number;
  readonly then: number;
  readonly rise: number;
  readonly length?: number;
}

/**
 * Where line `first`→`then` joins two blocks: the frame both are in, by its
 * area's id, "" for the whole picture, and each block, by a key: a card,
 * or the box of an area inside the frame.
 */
function jointOf(chains: Flow["chains"], first: number, then: number): { frame: string; from: string; to: string } {
  const [a, b] = [chains[first]!, chains[then]!];
  let depth = 0;
  while (depth < a.length && depth < b.length && a[depth] === b[depth]) depth++;
  const block = (chain: readonly string[], card: number) => (depth < chain.length ? `a${chain[depth]}` : `c${card}`);
  return { frame: depth === 0 ? "" : a[depth - 1]!, from: block(a, first), to: block(b, then) };
}

/** Whether the steps in `next` lead from `from` to `to`. */
function reaches(next: ReadonlyMap<string, readonly string[]>, from: string, to: string): boolean {
  const seen = new Set([from]);
  const stack = [from];
  for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
    if (at === to) return true;
    for (const n of next.get(at) ?? []) {
      if (seen.has(n)) continue;
      seen.add(n);
      stack.push(n);
    }
  }
  return false;
}

/** How each of `flow`'s lines is weighed, by its place in `flow.lines`. */
export function lineKinds(flow: Flow): LineKind[] {
  const cards = new Map<string, string[]>();
  const blocks = new Map<string, string[]>();
  const joints = flow.lines.map(({ first, then }) => jointOf(flow.chains, first, then));
  const add = (next: Map<string, string[]>, from: string, to: string) => next.set(from, [...(next.get(from) ?? []), to]);
  flow.lines.forEach(({ first, then }, i) => {
    add(cards, `${first}`, `${then}`);
    const { frame, from, to } = joints[i]!;
    add(blocks, `${frame}:${from}`, `${frame}:${to}`);
  });
  return flow.lines.map(({ first, then }, i): LineKind => {
    if (reaches(cards, `${then}`, `${first}`)) return "loop";
    const { frame, from, to } = joints[i]!;
    return reaches(blocks, `${frame}:${to}`, `${frame}:${from}`) ? "blocks" : "kept";
  });
}

/** An area's box, as the levels weigh it: the cards lines come into it at, and those they leave it from, and what's inside it. */
interface Box {
  readonly entries: Set<number>;
  readonly exits: Set<number>;
  /** What orders the cards inside it (see `insideOf`), worked out when first needed. */
  inside?: FlowLevels;
}

/**
 * The levels the kept lines, the area boxes and the cards `placed` at
 * edges put cards at, as `FlowLevels` reasons about them, which hints to
 * sit next to another card are added to one at a time. What orders the
 * cards inside each box is worked out from the kept lines and cards placed
 * at edges inside it, and each of the hints `hints` inside it that can hold
 * beside those and the hints before it. Should the cards placed at edges
 * together break the order, they're left out, so only the lines, the
 * boxes and the hints are weighed.
 */
export class HintLevels {
  private levels: FlowLevels;
  private boxes = new Map<string, Box>();
  /** The blocks each block leads to in its frame, by `${frame}:${block}` (see `jointOf`), along the kept lines and those run with the flow, and back along those turned round. */
  private blocks = new Map<string, string[]>();

  constructor(
    private readonly flow: Flow,
    private readonly kinds: readonly LineKind[],
    private readonly placed: readonly PlacedOnFlow[],
    private readonly hints: readonly LevelHint[],
  ) {
    const build = (withEdges: boolean) => {
      this.levels = new FlowLevels(flow.chains.length);
      this.boxes.clear();
      this.blocks.clear();
      flow.lines.forEach((_, i) => {
        if (kinds[i] === "kept") this.keep(i);
      });
      if (withEdges) addEdges(this.levels, flow.chains, placed);
      return this.levels;
    };
    this.levels = build(true);
    if (this.levels.goesRound()) build(false);
  }

  /** Whether the layout breaks the loops of lines itself (see `settle`): with area boxes, when some line closes a loop. */
  get breaksLoops(): boolean {
    return this.flow.chains.some((chain) => chain.length > 0) && this.kinds.some((kind) => kind !== "kept");
  }

  /** A copy, to add hints and lines to without changing this one. */
  copy(): HintLevels {
    const copy = Object.create(HintLevels.prototype) as HintLevels;
    return Object.assign(copy, {
      flow: this.flow,
      kinds: this.kinds,
      placed: this.placed,
      hints: this.hints,
      levels: this.levels.copy(),
      boxes: new Map([...this.boxes].map(([area, { entries, exits, inside }]) => [area, { entries: new Set(entries), exits: new Set(exits), ...(inside ? { inside } : {}) }])),
      blocks: new Map([...this.blocks].map(([block, next]) => [block, [...next]])),
    });
  }

  /**
   * Breaks every loop of lines along the flow, as the layout does with
   * area boxes, beside everything added so far, which it leaves as it is:
   * which lines, by their place in the flow, are turned round to run back,
   * and a copy of these levels with the others run with the flow. Some
   * line may be stuck: running it with the flow breaks a hint, yet turned
   * round it would close a loop of blocks with the lines run so far, and
   * ELK would turn one of them back. Then the lines are gone through again,
   * the stuck ones first, so they run back before the others are weighed;
   * and should one still be stuck, the reasons it can't run with the flow
   * are given.
   */
  settle(): { turned: boolean[]; settled: HintLevels; stuck?: Reason[] } {
    const loops = this.flow.lines.flatMap((_, i) => (this.kinds[i] === "kept" ? [] : [i]));
    const first: number[] = [];
    for (;;) {
      const settled = this.copy();
      const { turned, stuck } = settled.settleIn([...first, ...loops.filter((i) => !first.includes(i))]);
      if (!stuck || first.includes(stuck.line)) return { turned, settled, ...(stuck ? { stuck: stuck.why } : {}) };
      first.push(stuck.line);
    }
  }

  /**
   * The steps the layout adds inside the area boxes so that everything
   * added so far holds: in each box, a card lines leave it from before a
   * card lines come into it at, as many levels before it as the levels
   * outside need, where nothing inside the box puts the second at or
   * before the first, and nothing inside puts them that far apart. Packed
   * knowing only what's inside it, the box might put them nearer, level,
   * or the other way round; with the step, it stretches to put them as far
   * apart as they need. With `weigh`, each step also says how far apart
   * the steps between cards, weighed that way, put the two (see
   * `FlowLevels.furthest`).
   */
  steps(weigh?: Weigh): BoxStep[] {
    return [...this.boxes].flatMap(([area, { entries, exits }]) => {
      if (entries.size === 0 || exits.size === 0) return [];
      const inner = this.insideOf(area);
      return [...exits].flatMap((exit) =>
        [...entries].flatMap((entry) => {
          if (entry === exit || inner.furthest(entry, exit)) return [];
          const rise = this.levels.furthest(exit, entry)?.rise ?? 0;
          if (rise < 1 || rise <= (inner.furthest(exit, entry)?.rise ?? 0)) return [];
          const length = weigh && this.levels.furthest(exit, entry, weigh)?.rise;
          return [{ first: exit, then: entry, rise, ...(length !== undefined && Number.isFinite(length) ? { length } : {}) }];
        }),
      );
    });
  }

  /** Breaks the loops as `settle` says, going through the lines in `order`, and stops at the first line stuck. */
  private settleIn(order: readonly number[]): { turned: boolean[]; stuck?: { line: number; why: Reason[] } } {
    const turned = this.flow.lines.map(() => false);
    for (const i of order) {
      const { first, then } = this.flow.lines[i]!;
      const { frame, from, to } = jointOf(this.flow.chains, first, then);
      const [ahead, back] = [`${frame}:${from}`, `${frame}:${to}`];
      // A line that would close a loop of blocks runs back, round it.
      const broken = reaches(this.blocks, back, ahead) ? [] : this.tryKeep(i);
      if (!broken) continue;
      turned[i] = true;
      if (!reaches(this.blocks, ahead, back)) this.blocks.set(back, [...(this.blocks.get(back) ?? []), ahead]);
      else if (this.kinds[i] === "blocks") return { turned, stuck: { line: i, why: broken } };
    }
    return { turned };
  }

  /**
   * Runs lines `lines` of the flow with the flow, by their place in it, as
   * the layout's own pass may have: whether that breaks nothing added so
   * far. Lines that would close a loop of blocks may, as a box can reach
   * before and past the cards beside it.
   */
  runs(lines: readonly number[]): boolean {
    return lines.every((i) => this.tryKeep(i) === undefined);
  }

  /**
   * Runs line `i` of the flow with the flow when that breaks nothing added
   * so far: when it would, it's left out, and the reasons that together
   * break are given.
   */
  private tryKeep(i: number): Reason[] | undefined {
    const { k, first, then } = this.flow.lines[i]!;
    const back = this.levels.furthest(then, first);
    if (back && back.rise + 1 > 0) return [{ kind: "line", k, first, then }, ...back.why];
    this.keep(i);
    return undefined;
  }

  /** Puts card `card` `rise` levels after card `of`, and no more, as a hint to sit next to it asks. */
  add(hint: LevelHint): void {
    this.levels.addNextTo(hint);
  }

  /** Whether a hint can be added (see `FlowLevels.holds`). */
  holds(hint: LevelHint): boolean {
    return this.levels.holds(hint);
  }

  /** Why a hint can't be added, if it can't (see `FlowLevels.clash`). */
  clash(hint: LevelHint): ReturnType<FlowLevels["clash"]> {
    return this.levels.clash(hint);
  }

  /**
   * Runs line `i` of the flow with the flow: its second card at least a
   * level after its first. With area boxes, it notes the cards it comes
   * into boxes at and leaves them from, by the box's area, and the two
   * blocks it joins in order.
   */
  private keep(i: number): void {
    const { k, first, then } = this.flow.lines[i]!;
    this.levels.step(first, then, 1, { kind: "line", k, first, then });
    const [from, to] = [this.flow.chains[first]!, this.flow.chains[then]!];
    for (const area of to) if (!from.includes(area)) this.boxOf(area).entries.add(then);
    for (const area of from) if (!to.includes(area)) this.boxOf(area).exits.add(first);
    const joint = jointOf(this.flow.chains, first, then);
    const [ahead, back] = [`${joint.frame}:${joint.from}`, `${joint.frame}:${joint.to}`];
    this.blocks.set(ahead, [...(this.blocks.get(ahead) ?? []), back]);
  }

  private boxOf(area: string): Box {
    const known = this.boxes.get(area);
    if (known) return known;
    const box: Box = { entries: new Set(), exits: new Set() };
    this.boxes.set(area, box);
    return box;
  }

  /**
   * What orders `area`'s cards inside its box: the kept lines, the hints
   * and the cards placed at edges inside it, as levels. As outside, cards
   * placed at edges that break the order together are left out, and so is
   * each hint that can't hold beside those and the hints before it.
   */
  private insideOf(area: string): FlowLevels {
    const box = this.boxOf(area);
    if (box.inside) return box.inside;
    const { chains, lines } = this.flow;
    const within = (c: number) => chains[c]!.includes(area);
    const placed = this.placed.filter(({ card, area: frame }) => frame !== undefined && within(card) && chains[card]!.indexOf(frame) >= chains[card]!.indexOf(area));
    const build = (edges: boolean) => {
      const inner = new FlowLevels(chains.length);
      lines.forEach(({ k, first, then }, i) => {
        if (this.kinds[i] === "kept" && within(first) && within(then)) inner.step(first, then, 1, { kind: "line", k, first, then });
      });
      if (edges) addEdges(inner, chains, placed);
      return inner;
    };
    const withEdges = build(true);
    const inner = withEdges.goesRound() ? build(false) : withEdges;
    for (const hint of this.hints) if (within(hint.card) && within(hint.of) && inner.holds(hint)) inner.addNextTo(hint);
    box.inside = inner;
    return inner;
  }
}

/**
 * Each frame's first or last level as a point, for the cards `placed` at
 * the edge the flow starts or ends at: every card in the frame is at or
 * after the first, at or before the last. The frame is the placed card's
 * area's box, holding every card in it at any depth, or without one, the
 * whole picture.
 */
function addEdges(levels: FlowLevels, chains: Flow["chains"], placed: readonly PlacedOnFlow[]): void {
  const frames = new Map<string, PlacedOnFlow[]>();
  for (const one of placed) {
    const frame = `${one.atStart}:${one.area ?? ""}`;
    frames.set(frame, [...(frames.get(frame) ?? []), one]);
  }
  for (const group of frames.values()) {
    const edge = levels.point();
    const { atStart, area } = group[0]!;
    const cards = group.map(({ card }) => card);
    for (const card of cards) (atStart ? levels.step(card, edge, 0, { kind: "edge", card }) : levels.step(edge, card, 0, { kind: "edge", card }));
    chains.forEach((chain, c) => {
      if (!cards.includes(c) && area !== undefined && !chain.includes(area)) return;
      if (atStart) levels.step(edge, c, 0, { kind: "frame" });
      else levels.step(c, edge, 0, { kind: "frame" });
    });
  }
}
