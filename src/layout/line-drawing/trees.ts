/**
 * The trees lines that share an end run in as. Lines into one parent meet it
 * at one port, under one triangle, and run into it as one tree, as UML draws
 * them; lines out of one owner leave its one diamond the same way. The first
 * line of a group drawn lays the tree's trunk, from the port's seed, where a
 * line first may turn, out along its route. Each later line ends where it
 * meets the tree, at a right angle or running on along it, and runs on
 * along the tree to the port from there, so the lines part once and never
 * meet again. A line never runs through its own tree.
 */
import type { End } from "./ends";
import { DX, DY, reverse, type Dir, type Grid } from "./grid";
import type { Terminal } from "./search";

/** One tree: its port's seed, and for each grid point on it, the way the tree runs on from it toward its port. */
interface Tree {
  readonly seed: number;
  readonly ways: Map<number, Dir>;
}

export class Trees {
  private readonly trees = new Map<string, Tree>();

  constructor(private readonly grid: Grid) {}

  /** Whether the group `owner` has a tree yet. */
  has(owner: string): boolean {
    return this.trees.has(owner);
  }

  /** Whether a grid point is on the tree of `owner`. */
  holds(owner: string, cell: number): boolean {
    return this.trees.get(owner)?.ways.has(cell) ?? false;
  }

  /**
   * Where a line may meet the tree of `owner` at its `end`: every point on
   * it. A line's `to` end runs into the tree, the way the tree runs on
   * toward its port; its `from` end runs out of it, back the other way.
   */
  terminals(owner: string, end: End): Terminal[] {
    return [...this.trees.get(owner)!.ways].map(([cell, way]) => ({ cell, dir: end === "to" ? way : reverse(way), cost: 0 }));
  }

  /** The grid points from `cell`, on the tree of `owner`, along it to its port's seed. */
  toSeed(owner: string, cell: number): number[] {
    const { seed, ways } = this.trees.get(owner)!;
    const path = [cell];
    for (let at = cell; at !== seed; ) {
      const way = ways.get(at)!;
      at += DX[way] + DY[way] * this.grid.columns;
      path.push(at);
    }
    return path;
  }

  /**
   * Grows the tree of `owner` along a line's route out from where it meets
   * the tree, `outward`: from the port's seed, for the line that lays the
   * trunk, into the way `seedWay` leads into the port, or from where it
   * joins the tree. The route's last point, at its other card, stays off
   * the tree, so no line joins the tree there.
   */
  grow(owner: string, outward: readonly number[], seedWay: Dir): void {
    const tree = this.trees.get(owner) ?? this.trees.set(owner, { seed: outward[0]!, ways: new Map([[outward[0]!, seedWay]]) }).get(owner)!;
    for (let k = 1; k < outward.length - 1; k++) tree.ways.set(outward[k]!, this.grid.wayTo(outward[k]!, outward[k - 1]!));
  }
}
