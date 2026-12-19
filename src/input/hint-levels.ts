/**
 * The levels along the flow that placement hints are weighed against, as
 * validation and layout both reason about them (see `FlowLevels`): the
 * lines along the flow, the cards placed at the edges the flow starts and
 * ends at, the hints themselves, and with area boxes, the boxes.
 *
 * With area boxes, each area's box is packed first, inside out, as one
 * block, knowing only what's inside it. A line from outside a box comes
 * into it at one of its cards, and a line out of it leaves from one. When
 * something inside the box orders two such cards (a line, a hint, or a
 * card placed at the edge of an area in it), the box keeps that order, as
 * tight as packing makes it; and when it puts the card lines leave from
 * at or after the one they come into, the box can't reach from beside one
 * card outside it to beside another. When nothing inside orders them, the
 * layout puts the card lines leave from directly before the other where
 * the hints need it (see `steps`), but no further. So a box comes between
 * two cards when the lines lead from the first into it and out of it to
 * the second, and the box can't reach that far.
 *
 * One line of every loop runs back against the flow, and which one is up
 * to the layout, so lines round a loop don't count: neither round a loop
 * of cards, nor with area boxes round a loop of blocks in one frame, as
 * when two boxes are joined both ways. ELK breaks such loops itself; where
 * hints are given, the layout breaks them instead, turning round the lines
 * that would break a hint (see `boxesForHints`).
 */
import type { Direction, Side } from "./definitions";
import { FlowLevels, type Reason, type Way } from "./flow-levels";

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

/** A step to add to the levels: `to` at least `rise` levels after `from`, and why. */
interface Step {
  readonly from: number;
  readonly to: number;
  readonly rise: number;
  readonly why: Reason;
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

/** A card's hint to sit next to another: `rise` levels after it, one after, one before for -1, or level with it for 0. */
export interface LevelHint {
  readonly card: number;
  readonly of: number;
  readonly rise: number;
}

/** Two cards in an area's box that the layout puts one before the other along the flow, though nothing inside the box asks for it (see `steps`). */
export interface BoxStep {
  readonly first: number;
  readonly then: number;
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

/** What orders the cards inside an area's box (see `insideOf`): the levels, and each card's level in them, as late as they let it. */
interface Inside {
  readonly levels: FlowLevels;
  readonly at: ReadonlyMap<number, number>;
}

/** An area's box, as the levels weigh it: the cards lines come into it at, and those they leave it from, and what's inside it. */
interface Box {
  readonly entries: Set<number>;
  readonly exits: Set<number>;
  /** Worked out when first needed. */
  inside?: Inside;
}

/**
 * The levels the kept lines, the area boxes and the cards `placed` at
 * edges put cards at, as `FlowLevels` reasons about them, which hints to
 * sit next to another card are added to one at a time. What orders the
 * cards inside each box is worked out from the kept lines and cards placed
 * at edges inside it, and each of the hints `hints` inside it that can hold
 * beside those and the hints before it. Should the cards placed at edges
 * together break the order, they're left out, so only the lines, the
 * boxes and the hints are weighed; and without `edges`, they're only
 * weighed inside the boxes.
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
    edges = true,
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
    this.levels = build(edges);
    if (edges && this.levels.goesRound()) build(false);
  }

  /** Whether the layout breaks the loops of lines itself (see `boxesForHints`): with area boxes, when some line closes a loop. */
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
   * Breaks every loop of lines along the flow, as `boxesForHints` says,
   * beside everything added so far, which it leaves as it is: which lines,
   * by their place in the flow, are turned round to run back, and a copy
   * of these levels with the others run with the flow. Some line may be
   * stuck: running it with the flow breaks a hint, yet turned round it
   * would close a loop of blocks with the lines run so far, and ELK would
   * turn one of them back. Then the lines are gone through again, the stuck
   * ones first, so they run back before the others are weighed; and should
   * one still be stuck, the reasons it can't run with the flow are given.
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
   * card lines come into it at, where nothing inside the box orders the
   * two but the levels outside it put the second after the first. Packed
   * knowing only what's inside it, the box might put them level, or the
   * other way round; with the step, it puts the first directly before the
   * second, as far as the levels let a box reach (see `rigid`).
   */
  steps(): BoxStep[] {
    return [...this.boxes].flatMap(([area, { entries, exits }]) => {
      if (entries.size === 0 || exits.size === 0) return [];
      const { levels: inner } = this.insideOf(area);
      return [...exits].flatMap((exit) =>
        [...entries].flatMap((entry) => {
          if (entry === exit || inner.furthest(entry, exit) || inner.furthest(exit, entry)) return [];
          const way = this.levels.furthest(exit, entry);
          return way && way.rise >= 1 ? [{ first: exit, then: entry }] : [];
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
   * Runs line `i` of the flow with the flow when that breaks nothing added
   * so far (see `stepsOf`): when it would, it's left out, and the reasons
   * that together break are given.
   */
  private tryKeep(i: number): Reason[] | undefined {
    const { steps, entries, exits } = this.stepsOf(i);
    const added: number[] = [];
    for (const step of steps) {
      const back = this.levels.furthest(step.to, step.from);
      if (back && back.rise + step.rise > 0) {
        for (const from of added.reverse()) this.levels.unstep(from);
        return [step.why, ...back.why];
      }
      this.levels.step(step.from, step.to, step.rise, step.why);
      added.push(step.from);
    }
    this.record(i, entries, exits);
    return undefined;
  }

  /** The furthest way from card `from` to card `to`, along the flow: none when nothing puts one after the other. */
  furthest(from: number, to: number): Way | undefined {
    return this.levels.furthest(from, to);
  }

  /** Puts card `card` `rise` levels after card `of`, and no more, as a hint to sit next to it asks. */
  add({ card, of, rise }: LevelHint): void {
    this.levels.step(of, card, rise, { kind: "next to", card });
    this.levels.step(card, of, -rise, { kind: "next to", card });
  }

  /** Whether a hint can be added: nothing already puts its card further than `rise` levels after the other, or before it. */
  holds({ card, of, rise }: LevelHint): boolean {
    const after = this.levels.furthest(of, card);
    const before = this.levels.furthest(card, of);
    return !(after && after.rise > rise) && !(before && before.rise > -rise);
  }

  /** Runs line `i` of the flow with the flow, as a kept line (see `stepsOf`). */
  private keep(i: number): void {
    const { steps, entries, exits } = this.stepsOf(i);
    for (const { from, to, rise, why } of steps) this.levels.step(from, to, rise, why);
    this.record(i, entries, exits);
  }

  /** Notes line `i` of the flow as run with the flow: the cards it comes into boxes at and leaves them from, and the two blocks it joins in order. */
  private record(i: number, entries: readonly [string, number][], exits: readonly [string, number][]): void {
    for (const [area, card] of entries) this.boxOf(area).entries.add(card);
    for (const [area, card] of exits) this.boxOf(area).exits.add(card);
    const { first, then } = this.flow.lines[i]!;
    const { frame, from, to } = jointOf(this.flow.chains, first, then);
    this.blocks.set(`${frame}:${from}`, [...(this.blocks.get(`${frame}:${from}`) ?? []), `${frame}:${to}`]);
  }

  /**
   * What running line `i` of the flow with the flow adds: its second card
   * at least a level after its first, and with area boxes, each box it
   * comes into, or leaves, as one block (see `rigid`); and the cards it
   * comes into those boxes at, or leaves them from, by the box's area.
   */
  private stepsOf(i: number): { steps: Step[]; entries: [string, number][]; exits: [string, number][] } {
    const { k, first, then } = this.flow.lines[i]!;
    const steps: Step[] = [{ from: first, to: then, rise: 1, why: { kind: "line", k, first, then } }];
    const [from, to] = [this.flow.chains[first]!, this.flow.chains[then]!];
    const entries = to.flatMap((area): [string, number][] => (from.includes(area) || this.boxOf(area).entries.has(then) ? [] : [[area, then]]));
    const exits = from.flatMap((area): [string, number][] => (to.includes(area) || this.boxOf(area).exits.has(first) ? [] : [[area, first]]));
    for (const [area] of entries) for (const exit of this.boxOf(area).exits) steps.push(...this.rigid(area, then, exit));
    for (const [area] of exits) for (const entry of this.boxOf(area).entries) steps.push(...this.rigid(area, entry, first));
    return { steps, entries, exits };
  }

  private boxOf(area: string): Box {
    const known = this.boxes.get(area);
    if (known) return known;
    const box: Box = { entries: new Set(), exits: new Set() };
    this.boxes.set(area, box);
    return box;
  }

  /**
   * Keeps card `exit`, which a line leaves `area`'s box from, no further
   * before card `entry`, which a line comes into it at, than the box can
   * put it: the box is packed knowing only what's inside it, as tight as
   * that lets it. The two are weighed as the box lies with each card as
   * late along the flow as what's inside it lets (see `insideOf`), so every
   * two cards of a box are weighed from the one arrangement of it, and
   * steps through several of them add up to no more than that arrangement
   * puts between the first and last. Where something inside the box orders
   * the two, that's as far as it reaches, and not at all when it puts
   * `exit` at or after `entry`; where nothing does, the layout may put
   * `exit` directly before `entry` (see `steps`).
   */
  private rigid(area: string, entry: number, exit: number): Step[] {
    if (entry === exit) return [];
    const { levels: inner, at } = this.insideOf(area);
    const apart = at.get(exit)! - at.get(entry)!;
    const rise = inner.furthest(entry, exit) || inner.furthest(exit, entry) ? Math.min(0, apart) : Math.min(-1, apart);
    return [{ from: entry, to: exit, rise, why: { kind: "box", area, entry, exit } }];
  }

  /**
   * What orders `area`'s cards inside its box: the kept lines, the hints
   * and the cards placed at edges inside it, as levels, and each card's
   * level in them, as late along the flow as they let it. As outside, cards
   * placed at edges that break the order together are left out, and so is
   * each hint that can't hold beside those and the hints before it.
   */
  private insideOf(area: string): Inside {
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
    for (const { card, of, rise } of this.hints) {
      if (!within(card) || !within(of)) continue;
      const [after, before] = [inner.furthest(of, card), inner.furthest(card, of)];
      if ((after && after.rise > rise) || (before && before.rise > -rise)) continue;
      inner.step(of, card, rise, { kind: "next to", card });
      inner.step(card, of, -rise, { kind: "next to", card });
    }
    // Each card lies before the last level by the furthest way from it to another card.
    const cards = chains.flatMap((chain, c) => (within(c) ? [c] : []));
    const at = new Map(cards.map((c) => [c, -Math.max(0, ...cards.map((other) => inner.furthest(c, other)?.rise ?? 0))]));
    box.inside = { levels: inner, at };
    return box.inside;
  }

  /**
   * The furthest way from card `first` to card `then` when it puts them
   * more than `most` levels apart through an area's box, which moves as one
   * block: none when nothing puts them that far apart, or only cards do.
   */
  boxBetween(first: number, then: number, most: number): Way | undefined {
    const way = this.levels.furthest(first, then);
    return way && way.rise > most && way.why.some((why) => why.kind === "box") ? way : undefined;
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

/**
 * What the layout does with area boxes so that the cards `placed` at edges
 * and the hints `hints` hold: which lines along the flow it turns round, by
 * their place in `flow.lines`, and which steps it adds inside the boxes
 * (see `HintLevels.steps`).
 *
 * Lines round a loop, of cards or of blocks, don't count when hints are
 * weighed, as one line of each loop runs back; but ELK, which breaks the
 * loops, keeps the others in order, and may keep the very ones the hints
 * need to run back. So the layout breaks the loops itself: each line round
 * one, in the order given, runs with the flow unless it would close a loop
 * of blocks in its frame with the lines run with the flow so far, or break
 * something beside the kept lines, the boxes, the cards placed at edges,
 * every hint and those lines; then it's turned round (see
 * `HintLevels.settle`). Validation refuses a hint that leaves a line stuck,
 * so every loop is broken and every hint kept. Neither lines nor steps
 * without boxes, or without hints and cards placed at edges; and no line is
 * turned when none closes a loop.
 */
export function boxesForHints(flow: Flow, placed: readonly PlacedOnFlow[], hints: readonly LevelHint[]): { turned: boolean[]; steps: BoxStep[] } {
  const none = { turned: flow.lines.map(() => false), steps: [] };
  if ((hints.length === 0 && placed.length === 0) || flow.chains.every((chain) => chain.length === 0)) return none;
  const levels = new HintLevels(flow, lineKinds(flow), placed, hints);
  for (const hint of hints) if (levels.holds(hint)) levels.add(hint);
  if (!levels.breaksLoops) return { turned: none.turned, steps: levels.steps() };
  const { turned, settled } = levels.settle();
  return { turned, steps: settled.steps() };
}
