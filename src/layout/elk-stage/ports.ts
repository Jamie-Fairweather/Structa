/**
 * The ports ELK is given for the ends of lines that attach at fixed points,
 * as a relationship's do at its tables' columns, and the sides they go on.
 */
import type { ElkNode } from "elkjs/lib/elk-api";
import type { Point } from "../../geometry";
import type { Graph, LayoutCard, LayoutLine, PortSpan, Scene } from "../model";

/** A port's side: left or right, or, for a provisional port, wherever ELK puts it. */
export type Side = "left" | "right" | "free";

/**
 * The sides a line with ports attaches on, and whether ELK is given it
 * reversed, so that it runs with the flow, from an earlier layer to a later one.
 */
export interface Sides {
  readonly from: Side;
  readonly to: Side;
  readonly reversed: boolean;
}

/** One end of a line with ports, in one pass. */
interface End {
  readonly line: number;
  readonly end: "from" | "to";
  readonly card: number;
  readonly span: PortSpan;
  readonly side: Side;
}

/** An end's own port: its generated id, its side and, once fixed, where on its card it sits. */
export interface Port {
  readonly id: string;
  readonly side: Side;
  readonly at?: Point;
}

/**
 * Every line end's own port for one pass: zero-size, with generated ids (p0_0,
 * p0_1, …) in the order the lines use them, so only the ports used exist.
 * Provisional ports are free. Fixed ones sit on their card's left or right
 * side, spread over their span with the others that share it, in the order
 * their lines head off, as seen in the pass `earlier` whose arrangement this one keeps.
 */
export function placePorts<C extends LayoutCard>(
  graph: Graph<C, LayoutLine, unknown>,
  sides: readonly Sides[],
  earlier: Scene<C, unknown, unknown> | undefined,
) {
  const ends = graph.lines.flatMap((line, i): [End, End] | [] => {
    const side = sides[i];
    if (!line.ports || !side) return [];
    return [
      { line: i, end: "from", card: line.from, span: line.ports.from, side: side.from },
      { line: i, end: "to", card: line.to, span: line.ports.to, side: side.to },
    ];
  });

  // How far down its card each fixed end sits: spread over its span with the ends that share it and its side.
  const heights = new Map<End, number>();
  const groups = new Map<string, End[]>();
  for (const end of ends) {
    if (end.side === "free") continue;
    const key = `${end.card} ${end.side} ${end.span.top} ${end.span.bottom}`;
    groups.set(key, [...(groups.get(key) ?? []), end]);
  }
  for (const group of groups.values()) {
    const headed = group.map((end) => ({ end, heading: heading(end, graph, sides, earlier) }));
    // Ties go by line, then the from end before the to end, so a line to its own card has its ends side by side.
    headed.sort((a, b) => a.heading - b.heading || a.end.line - b.end.line || (a.end.end === "from" ? -1 : 1));
    const { top, bottom, gap } = group[0]!.span;
    const step = group.length > 1 ? Math.min(gap, (bottom - top) / (group.length - 1)) : 0;
    headed.forEach(({ end }, j) => heights.set(end, (top + bottom) / 2 + (j - (group.length - 1) / 2) * step));
  }

  const byCard = new Map<number, Port[]>();
  const port = (end: End): Port => {
    const list = byCard.get(end.card) ?? [];
    byCard.set(end.card, list);
    const y = heights.get(end);
    const x = end.side === "right" ? graph.cards[end.card]!.width : 0;
    const made: Port = { id: `p${end.card}_${list.length}`, side: end.side, ...(y === undefined ? {} : { at: { x, y } }) };
    list.push(made);
    return made;
  };
  const byLine = new Map<number, { from: Port; to: Port }>();
  for (let k = 0; k < ends.length; k += 2) byLine.set(ends[k]!.line, { from: port(ends[k]!), to: port(ends[k + 1]!) });
  return { byLine, byCard };
}

/**
 * Which way a line heads as it leaves its card's side, as seen in the pass
 * `earlier`: the angle from this end towards its other end, measured outwards
 * from the side, from straight up (-π/2) to straight down (π/2), and on round
 * for a line that doubles back. Ports down a side in this order don't cross
 * as they leave. A line to its own card heads straight out before it loops
 * back, and without an earlier pass every line heads straight out.
 */
function heading<C extends LayoutCard>(
  end: End,
  graph: Graph<C, LayoutLine, unknown>,
  sides: readonly Sides[],
  earlier: Scene<C, unknown, unknown> | undefined,
): number {
  const line = graph.lines[end.line]!;
  if (!earlier || line.from === line.to) return 0;
  const other =
    end.end === "from"
      ? { card: line.to, span: line.ports!.to, side: sides[end.line]!.to }
      : { card: line.from, span: line.ports!.from, side: sides[end.line]!.from };
  const point = ({ card, span, side }: { card: number; span: PortSpan; side: Side }): Point => {
    const placed = earlier.cards[card]!;
    return { x: placed.x + (side === "right" ? placed.card.width : 0), y: placed.y + (span.top + span.bottom) / 2 };
  };
  const [here, there] = [point(end), point(other)];
  return Math.atan2(there.y - here.y, end.side === "right" ? there.x - here.x : here.x - there.x);
}

/** ELK's view of a card's ports: fixed where they are, or, while provisional, free. */
export function elkPorts(ports: readonly Port[]): Pick<ElkNode, "ports" | "layoutOptions"> {
  if (ports.length === 0) return {};
  if (ports.every((port) => !port.at)) {
    return { layoutOptions: { "elk.portConstraints": "FREE" }, ports: ports.map(({ id }) => ({ id, width: 0, height: 0 })) };
  }
  return {
    layoutOptions: { "elk.portConstraints": "FIXED_POS" },
    ports: ports.map(({ id, side, at }) => ({
      id,
      width: 0,
      height: 0,
      x: at!.x,
      y: at!.y,
      layoutOptions: { "elk.port.side": side === "right" ? "EAST" : "WEST" },
    })),
  };
}
