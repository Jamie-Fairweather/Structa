/**
 * The room along the flow that the cards of one block of cards next to
 * each other need between them (see `next-to.ts`). A block is placed
 * before packing, and then moves as one, so it can't stretch later for the
 * cards outside it. But the lines kept in order, from a card in the block
 * through cards outside it to another card in it, put those outside cards
 * between the two along the flow; and with the block's root placed at the
 * edge the flow starts or ends at, the cards outside the block that lines
 * put beyond a card in it, toward that edge, must fit before the root's
 * reach there too. So the cards in the block are placed that far apart, as
 * packing keeps the lines: each card the gap its line keeps past the last.
 */

/** Two cards a line, or a step, keeps in order along the flow: the first, the one after it, and the gap between them, in px. */
export interface Kept {
  readonly first: number;
  readonly then: number;
  readonly gap: number;
}

/** One way along a kept line, from one card to the other, with the gap between them. */
interface Link {
  readonly other: number;
  readonly gap: number;
}

export class FlowRoom {
  /** From each card, the cards lines put after it along the flow, and before it. */
  private readonly after: Link[][];
  private readonly before: Link[][];
  /** By the card a way ends at, how far the way from each card to it runs, as `between` gives it. */
  private readonly ways = new Map<number, (number | null | undefined)[]>();
  /** How far past each card the cards beyond it reach, after it and before it, as `beyond` gives it. */
  private readonly reaches = { after: new Map<number, number>(), before: new Map<number, number>() };

  /**
   * The room for cards `sizes` long along the flow, joined by the lines
   * kept in order `kept`, in the block whose cards are those `inBlock`.
   */
  constructor(
    private readonly sizes: readonly number[],
    kept: readonly Kept[],
    private readonly inBlock: (c: number) => boolean,
  ) {
    this.after = sizes.map(() => []);
    this.before = sizes.map(() => []);
    for (const { first, then, gap } of kept) {
      this.after[first]!.push({ other: then, gap });
      this.before[then]!.push({ other: first, gap });
    }
  }

  /**
   * How far card `to` must start after card `from` ends, in px, by the
   * lines from `from` to `to`, straight or through cards outside the block:
   * the furthest way, each card on it the gap its line keeps past the
   * last. None when no such lines lead from one to the other. Round a loop
   * of lines, a line back to a card the way has already passed is left out.
   */
  between(from: number, to: number): number | undefined {
    let ways = this.ways.get(to);
    if (!ways) {
      ways = this.sizes.map(() => undefined);
      this.ways.set(to, ways);
    }
    const known = ways;
    const passing = new Set<number>();
    // The furthest way from card `c`'s end to `to`'s start: null when there's none.
    const wayFrom = (c: number): number | null => {
      const found = known[c];
      if (found !== undefined) return found;
      passing.add(c);
      let most: number | null = null;
      for (const { other, gap } of this.after[c]!) {
        if (other === to) most = Math.max(most ?? -Infinity, gap);
        else if (!this.inBlock(other) && !passing.has(other)) {
          const rest = wayFrom(other);
          if (rest !== null) most = Math.max(most ?? -Infinity, gap + this.sizes[other]! + rest);
        }
      }
      passing.delete(c);
      known[c] = most;
      return most;
    };
    return wayFrom(from) ?? undefined;
  }

  /**
   * How far the cards outside the block that lines put after card `c`,
   * `far`, or before it, reach past its end, or before its start, in px,
   * through however many lines: each card the gap its line keeps past the
   * last. Round a loop of lines, a line back to a card the way has already
   * passed is left out.
   */
  beyond(c: number, far: boolean): number {
    const [links, known] = far ? [this.after, this.reaches.after] : [this.before, this.reaches.before];
    const passing = new Set<number>();
    const reach = (at: number): number => {
      const found = known.get(at);
      if (found !== undefined) return found;
      passing.add(at);
      let most = 0;
      for (const { other, gap } of links[at]!) if (!this.inBlock(other) && !passing.has(other)) most = Math.max(most, gap + this.sizes[other]! + reach(other));
      passing.delete(at);
      known.set(at, most);
      return most;
    };
    return reach(c);
  }
}
