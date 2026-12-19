/**
 * What packing and line drawing share about lines between tables, in an ER
 * diagram: lines whose ends attach at fixed spans of their tables' left and
 * right sides (their `ports`), at the rows of the columns they name or at
 * their headers. Which side each end goes on (the side rule), how far each
 * end runs straight out past its crow's foot, the gap two tables side by
 * side keep for those runs, and how far a line between two tables runs.
 */
import type { Box } from "../geometry";
import type { LayoutLine, PortSpan } from "./model";

/**
 * How far past the crow's foot at its end a line between tables runs
 * straight out of its table before it may turn: room for the rounded bend,
 * so the bend never cuts into the crow's foot.
 */
const PAST_MARK = 8;

/** How much room is left between two tables side by side, beyond each one's ends' straight runs: a lane or two for lines along the gap. */
const LANES = 16;

/** Whether a line attaches at fixed spans of its tables' sides: a line between tables. */
export function betweenTables(line: LayoutLine): line is LayoutLine & { readonly ports: { readonly from: PortSpan; readonly to: PortSpan } } {
  return line.ports !== undefined;
}

/** How far the end of a line between tables at `end` runs straight out of its table before it may turn: past its crow's foot and the bend after it. */
export function tableRun(line: LayoutLine, end: "from" | "to"): number {
  return (line.endMarks?.[end]?.length ?? 0) + PAST_MARK;
}

/**
 * How much of a line between tables, run straight across from one to the
 * other, its two ends take up, with a lane's room to spare: what's left
 * holds its label.
 */
export function tableRuns(line: LayoutLine): number {
  return tableRun(line, "from") + tableRun(line, "to") + LANES;
}

/**
 * The least gap across between two tables side by side, when the diagram
 * has lines between tables: room for the straight runs out of both their
 * facing sides, past the biggest crow's feet, and a lane or two between.
 * None when it has no such lines.
 */
export function tableGap(lines: readonly LayoutLine[]): number | undefined {
  const runs = lines.filter(betweenTables).flatMap((line) => [tableRun(line, "from"), tableRun(line, "to")]);
  return runs.length === 0 ? undefined : 2 * Math.max(...runs) + LANES;
}

/** A table's box, as packing or line drawing has it: where its left side is, and how wide it is. */
interface Across {
  readonly x: number;
  readonly width: number;
}

/**
 * The side rule: the sides a line between two different tables, `a` its
 * `from` table and `b` its `to`, meets them on. Each end faces the other
 * table when they're apart across; else both ends go on one side, the one
 * where the tables' edges are nearer, so the line goes round least, or the
 * right on a tie.
 */
export function sidesBetween(a: Across, b: Across): { from: "left" | "right"; to: "left" | "right" } {
  const [aRight, bRight] = [a.x + a.width, b.x + b.width];
  if (aRight <= b.x) return { from: "right", to: "left" };
  if (bRight <= a.x) return { from: "left", to: "right" };
  const side = Math.abs(aRight - bRight) <= Math.abs(a.x - b.x) ? "right" : "left";
  return { from: side, to: side };
}

/**
 * About how far a line between tables runs, from `a`'s side at `ay` down
 * it to `b`'s side at `by`, on the sides the side rule picks: across the
 * gap between their facing sides, up or down from one row to the other,
 * and, when the two tables overlap across, out and round to the same side
 * of both.
 */
export function sideGap(a: Box, ay: number, b: Box, by: number): number {
  const across = Math.max(0, a.x - (b.x + b.width), b.x - (a.x + a.width));
  const rise = Math.abs(a.y + ay - (b.y + by));
  if (across > 0) return across + rise;
  return rise + Math.min(Math.abs(a.x + a.width - (b.x + b.width)), Math.abs(a.x - b.x)) + 2 * PAST_MARK;
}
