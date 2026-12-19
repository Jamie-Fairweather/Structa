/**
 * Where cards lie along the flow, as validation reasons about it for
 * placement hints. Each card sits at a level along the flow, counted in
 * cards: a line along the flow puts its second card at least one level
 * after its first; a card placed next to another along the flow sits
 * exactly one level after or before it, with nothing between them; one
 * placed beside it across the flow sits at its level; and a card placed at
 * the edge the flow starts or ends at is at the first or last level of its
 * frame. Cards are drawn about the same size and lined up with the cards
 * they're next to, so these are what packing can keep.
 *
 * The levels are steps between cards, each saying how many levels at
 * least the second lies after the first: hints that can't all hold make a
 * round of steps that comes back further along than it set out. Hints are
 * added one at a time, each only when it makes no such round, so the steps
 * never go round that way and the furthest way from one card to another is
 * always found.
 */

/** Why a step holds: a line, a card placed next to another, or a card placed at an edge. */
export type Reason =
  | { readonly kind: "line"; readonly k: number; readonly first: number; readonly then: number }
  | { readonly kind: "next to"; readonly card: number }
  | { readonly kind: "edge"; readonly card: number }
  | { readonly kind: "frame" };

/** A step from one point to another: the other lies at least `rise` levels further along the flow. */
interface Step {
  readonly to: number;
  readonly rise: number;
  readonly why: Reason;
}

/** The furthest way from one point to another: how many levels it rises, and the steps along it. */
export interface Way {
  readonly rise: number;
  readonly why: readonly Reason[];
}

/**
 * The steps between points: the cards, by their place in the list, and
 * any points added for frames (see `point`).
 */
export class FlowLevels {
  private readonly steps: Step[][];

  constructor(cards: number) {
    this.steps = Array.from({ length: cards }, () => []);
  }

  /** A new point, such as the last level of a frame, that cards can step to or from: its number. */
  point(): number {
    this.steps.push([]);
    return this.steps.length - 1;
  }

  /** Puts `to` at least `rise` levels after `from`. */
  step(from: number, to: number, rise: number, why: Reason): void {
    this.steps[from]!.push({ to, rise, why });
  }

  /** Takes back the last step from `from`. */
  unstep(from: number): void {
    this.steps[from]!.pop();
  }

  /**
   * The furthest way from point `from` to point `to`, along the steps: none
   * when there's no way. The furthest way to each point is found by going
   * over the points whose way grew, until none grows. Should the steps go
   * round and come back further along, which adding them one at a time
   * keeps from happening, that is the furthest way, as no hint can hold.
   */
  furthest(from: number, to: number): Way | undefined {
    const rise = this.steps.map(() => -Infinity);
    const came = this.steps.map((): { from: number; step: Step } | undefined => undefined);
    const grown = this.steps.map(() => 0);
    rise[from] = 0;
    const queue = [from];
    const waiting = new Set(queue);
    for (let at = queue.shift(); at !== undefined; at = queue.shift()) {
      waiting.delete(at);
      for (const step of this.steps[at]!) {
        if (rise[at]! + step.rise <= rise[step.to]!) continue;
        rise[step.to] = rise[at]! + step.rise;
        came[step.to] = { from: at, step };
        if (++grown[step.to]! > this.steps.length) return { rise: Infinity, why: [step.why] };
        if (!waiting.has(step.to)) {
          waiting.add(step.to);
          queue.push(step.to);
        }
      }
    }
    if (rise[to] === -Infinity) return undefined;
    const why: Reason[] = [];
    for (let at = to; at !== from; ) {
      const { from: before, step } = came[at]!;
      why.unshift(step.why);
      at = before;
    }
    return { rise: rise[to]!, why };
  }

  /**
   * Whether the steps go round somewhere and come back further along than
   * they set out, while no step goes back, as before any card is placed
   * next to another: then they do when a step that rises leads to a point
   * that leads back to where it starts. Each point's group of points that
   * lead to each other is found once (Tarjan's way), so this takes no
   * longer than going over every step once.
   */
  goesRound(): boolean {
    const n = this.steps.length;
    const index = new Array<number>(n).fill(-1);
    const low = new Array<number>(n).fill(0);
    const group = new Array<number>(n).fill(-1);
    const stack: number[] = [];
    const onStack = new Array<boolean>(n).fill(false);
    let next = 0;
    for (let root = 0; root < n; root++) {
      if (index[root] !== -1) continue;
      // Each point being visited, with how many of its steps are done, without recursion: diagrams can be deep.
      const visiting: [number, number][] = [[root, 0]];
      index[root] = low[root] = next++;
      stack.push(root);
      onStack[root] = true;
      while (visiting.length > 0) {
        const top = visiting[visiting.length - 1]!;
        const [at, done] = top;
        const step = this.steps[at]![done];
        if (step) {
          top[1]++;
          if (index[step.to] === -1) {
            index[step.to] = low[step.to] = next++;
            stack.push(step.to);
            onStack[step.to] = true;
            visiting.push([step.to, 0]);
          } else if (onStack[step.to]) low[at] = Math.min(low[at]!, index[step.to]!);
          continue;
        }
        visiting.pop();
        if (visiting.length > 0) {
          const parent = visiting[visiting.length - 1]![0];
          low[parent] = Math.min(low[parent]!, low[at]!);
        }
        if (low[at] !== index[at]) continue;
        for (let member = stack.pop(); member !== undefined; member = stack.pop()) {
          onStack[member] = false;
          group[member] = at;
          if (member === at) break;
        }
      }
    }
    return this.steps.some((steps, at) => steps.some(({ to, rise }) => rise > 0 && group[to] === group[at]));
  }
}
