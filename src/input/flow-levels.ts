/**
 * Where cards lie along the flow, as validation and layout reason about it
 * for placement hints (see `hint-levels.ts`). Each card sits at a level
 * along the flow, counted in cards: a line along the flow puts its second
 * card at least one level after its first; a card placed next to another
 * along the flow sits exactly one level after or before it, with nothing
 * between them; one placed beside it across the flow sits at its level;
 * and a card placed at the edge the flow starts or ends at is at the first
 * or last level of its frame. Cards are drawn about the same size and lined up with the cards
 * they're next to, so these are what packing can keep.
 *
 * The levels are steps between cards, each saying how many levels at
 * least the second lies after the first: hints that can't all hold make a
 * round of steps that comes back further along than it set out. Hints are
 * added one at a time, each only when it makes no such round, so the steps
 * never go round that way and the furthest way from one card to another is
 * always found.
 */

/**
 * Why a step holds: a line, a card placed next to another, a card placed
 * at an edge, the frame such a card is at the edge of, or an area's box,
 * which moves as one block, from a card a line comes into it at to one a
 * line leaves it from (see `hint-levels.ts`).
 */
export type Reason =
  | { readonly kind: "line"; readonly k: number; readonly first: number; readonly then: number }
  | { readonly kind: "next to"; readonly card: number }
  | { readonly kind: "edge"; readonly card: number }
  | { readonly kind: "frame" }
  | { readonly kind: "box"; readonly area: string; readonly entry: number; readonly exit: number };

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

  /** A copy, with the same points and steps, to add steps to without changing these. */
  copy(): FlowLevels {
    const copy = new FlowLevels(this.steps.length);
    this.steps.forEach((steps, at) => copy.steps[at]!.push(...steps));
    return copy;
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

  /** Whether the steps go round somewhere and come back further along than they set out. */
  goesRound(): boolean {
    // Every point starts at level 0, as if a point before them all stepped to each.
    const rise = this.steps.map(() => 0);
    for (let round = 0; round <= this.steps.length; round++) {
      let grew = false;
      this.steps.forEach((steps, at) => {
        for (const { to, rise: by } of steps) {
          if (rise[at]! + by <= rise[to]!) continue;
          rise[to] = rise[at]! + by;
          grew = true;
        }
      });
      if (!grew) return false;
    }
    return true;
  }
}
