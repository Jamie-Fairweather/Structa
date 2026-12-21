/**
 * The ELK stage: today's layout, and the starting arrangement for the stages
 * after it. ELK decides which cards sit near which and in what order, and
 * routes every line.
 */
import type { ElkNode } from "elkjs/lib/elk-api";
import type { Direction } from "../../input";
import { createElk } from "../elk";
import { nameRoom, overlaps, segmentBox } from "../geometry";
import type { Graph, LayoutArea, LayoutCard, LayoutLine, Scene } from "../model";
import { layerConstraints, type BoxHints } from "../hints";
import { GROUPED, type LayoutProfile } from "../profiles";
import { ranWithFlow } from "../reading-order";
import { againstFlow, buildGraph, ELK_DIRECTION, sharedPorts, type Ends } from "./graph";
import { placePorts, type Side, type Sides } from "./ports";
import { layoutFailed, readScene } from "./read";

/** In pass 1, every line with ports has provisional ones, which ELK places as it would any line's ends. */
const PROVISIONAL: Sides = { from: "free", to: "free", reversed: false };

/**
 * The most layout passes the side rule gets: pass 1, then pass 2 and its
 * reruns. Keeping lines clear of areas' names can take more.
 */
const MAX_PASSES = 6;

/**
 * Lays the cards and lines out with ELK, inside boxes for the areas when any
 * are given. Only generated ids (n0, a0, p0_0, j0_0, e0, l0, …) reach ELK. The whole
 * profile goes in as global options, plus the direction and the options for
 * area boxes when there are any. Each card keeps the lines ELK ends on it
 * where its landing says.
 *
 * Lines with ports are laid out at least twice. Pass 1 gives each line end a
 * provisional port; the side rule then picks each end's side from where pass
 * 1 put the cards, and pass 2 lays the graph out again with only the ports
 * used, keeping pass 1's arrangement. When ELK still has to move a table to
 * make room for the lines at its sides, so that a side picked no longer
 * faces, those sides are picked again from where pass 2 put the tables, and
 * pass 2 runs again from there.
 *
 * No line comes near an area's name: ELK runs a line into a card at the
 * top-left of a box straight down past the name, or right beside it, where
 * the mark at its end reaches the name. So when a pass brings a line within
 * an area's name clearance, every later pass moves everything in that
 * area's box that far right of the name, beside it. That moves everything
 * else too, so passes go on until one brings no line too near a name it
 * hasn't moved for yet. With ports, areas are moved in the side rule's
 * passes, which run anyway. Any pass after those moves at least one more
 * area, so there's at most one more pass for each area.
 */
export async function elkStage<C extends LayoutCard, L extends LayoutLine, A extends LayoutArea>(
  graph: Graph<C, L, A>,
  profile: LayoutProfile,
  direction: Direction,
  hints: BoxHints,
): Promise<Scene<C, L, A>> {
  const ports = graph.lines.some((line) => line.ports);
  // The areas, by their place in the list, with everything in them beside their names.
  const beside = new Set<number>();
  // Without ports there's no side rule, so no pass 1, and each pass lays out afresh.
  let scene = ports ? await run(graph, profile, direction, { sides: graph.lines.map(() => PROVISIONAL), beside, hints }) : undefined;
  let sides = scene ? pickSides(graph.lines, scene, direction) : [];
  for (let pass = ports ? 2 : 1; ; pass++) {
    const next = await run(graph, profile, direction, { sides, earlier: scene, beside, hints });
    const near = nearNames(next).filter((i) => !beside.has(i));
    const again = ports ? pickSides(graph.lines, next, direction, sides) : sides;
    const held = again.every((s, i) => s.from === sides[i]!.from && s.to === sides[i]!.to);
    if (near.length === 0 && (held || pass >= MAX_PASSES)) return next;
    for (const i of near) beside.add(i);
    if (ports) scene = next;
    sides = again;
  }
}

/**
 * The areas, by their place in the list, whose name some line comes too
 * near: a straight run of it, or of a note's connector, comes within the
 * area's name clearance of the box round its name.
 */
function nearNames(scene: Scene<unknown, unknown, LayoutArea>): number[] {
  return scene.areas.flatMap(({ area, x, y }, i) => {
    const room = nameRoom(area);
    const kept = { ...room, x: x + room.x, y: y + room.y };
    const near = scene.lines.some(({ points }) => points.some((p, k) => k > 0 && overlaps(segmentBox(points[k - 1]!, p), kept)));
    return near ? [i] : [];
  });
}

/**
 * The side rule. With direction right, a line leaves the earlier of its two
 * tables (along the flow) on the right and enters the later one on the left;
 * tables that share a layer use their right sides. With direction down, each
 * end uses the side facing the other table's centre, and both ends use the
 * same side when the tables overlap across the flow. A table's link to itself
 * uses its right side at both ends.
 *
 * A line that runs against the flow goes to ELK reversed, so the next pass
 * keeps each table in the layer order this one found. Tables that overlap
 * across the flow may share either side, so a line between them keeps the
 * one it was given `previous`ly while both its ends still share it.
 */
function pickSides<C extends LayoutCard>(
  lines: readonly LayoutLine[],
  scene: Scene<C, unknown, unknown>,
  direction: Direction,
  previous?: readonly Sides[],
): Sides[] {
  return lines.map((line, i) => {
    const a = scene.cards[line.from]!;
    const b = scene.cards[line.to]!;
    if (line.from === line.to) return { from: "right", to: "right", reversed: false };
    // Which comes first along the flow: -1 the from card, 1 the to card, 0 neither (they share a layer).
    const along = direction === "right" ? order(a.x, a.card.width, b.x, b.card.width) : order(a.y, a.card.height, b.y, b.card.height);
    const reversed = along > 0;
    if (direction === "right") {
      if (along === 0) return { from: "right", to: "right", reversed };
      return reversed ? { from: "left", to: "right", reversed } : { from: "right", to: "left", reversed };
    }
    const [centreA, centreB] = [a.x + a.card.width / 2, b.x + b.card.width / 2];
    if (order(a.x, a.card.width, b.x, b.card.width) === 0) {
      const before = previous?.[i];
      if (before && before.from !== "free" && before.from === before.to) return { ...before, reversed };
      const side: Side = centreB >= centreA ? "right" : "left";
      return { from: side, to: side, reversed };
    }
    return { from: centreB > centreA ? "right" : "left", to: centreA > centreB ? "right" : "left", reversed };
  });
}

/** -1 when the span at `a` ends before the one at `b` starts, 1 when it starts after that one ends, 0 when they overlap. */
function order(a: number, aSize: number, b: number, bSize: number): -1 | 0 | 1 {
  if (a + aSize <= b) return -1;
  if (b + bSize <= a) return 1;
  return 0;
}

/**
 * What one pass is given beyond the graph: each line's sides (lines without
 * ports ignore theirs), the earlier pass whose arrangement it keeps, and the
 * areas, by their place in the list, with everything in them moved right of their names.
 */
interface Pass<C> {
  readonly sides?: readonly Sides[];
  readonly earlier?: Scene<C, unknown, unknown>;
  readonly beside: ReadonlySet<number>;
  /** What the placement hints ask of the layout, with area boxes (see `hintsInBoxes`). */
  readonly hints: BoxHints;
}

/**
 * One ELK layout pass. With area boxes and placement hints, ELK's own
 * choice of which line of each loop runs back stands when it keeps every
 * hint; when it doesn't, it's laid out again, given the lines the hints
 * turn round the other way round (see `hintsInBoxes`). ELK may still keep
 * some of those in order, as it does a line out of a card in its first
 * layer: the layout then keeps those in order too (see `layout`).
 */
async function run<C extends LayoutCard, L extends LayoutLine, A extends LayoutArea>(
  graph: Graph<C, L, A>,
  profile: LayoutProfile,
  direction: Direction,
  pass: Pass<C>,
): Promise<Scene<C, L, A>> {
  // Inside area boxes ELK keeps each box's cards together, and free lines choosing their way only spread the boxes out.
  const against = againstFlow(graph.lines, graph.cards.length, graph.areas.length === 0);
  const scene = await runWith(graph, profile, direction, pass, against);
  const { turned } = pass.hints.planned;
  const ran = ranWithFlow(scene, direction);
  if (!ran.some((r, i) => r && turned[i]) || pass.hints.keeps(ran)) return scene;
  return runWith(
    graph,
    profile,
    direction,
    pass,
    against.map((back, i) => back !== turned[i]),
  );
}

/** One ELK layout pass, with the lines `against` says given to ELK the other way round. */
async function runWith<C extends LayoutCard, L extends LayoutLine, A extends LayoutArea>(
  graph: Graph<C, L, A>,
  profile: LayoutProfile,
  direction: Direction,
  { sides = [], earlier, beside }: Pass<C>,
  against: readonly boolean[],
): Promise<Scene<C, L, A>> {
  const ports = placePorts(graph, sides, earlier);
  const shared = sharedPorts(graph.lines, against);
  const ends = graph.lines.map((line, i): Ends => {
    const own = ports.byLine.get(i);
    if (!own) {
      const sharing = shared.byLine.get(i);
      const [from, to] = [sharing?.from ?? `n${line.from}`, sharing?.to ?? `n${line.to}`];
      const repeated = sharing?.repeatedLabels ? { repeatedLabels: sharing.repeatedLabels } : {};
      return against[i] ? { sources: [to], targets: [from], reversed: true, ...repeated } : { sources: [from], targets: [to], reversed: false, ...repeated };
    }
    const { from, to } = own;
    const fixed = from.at && to.at ? { fixed: { from: from.at, to: to.at } } : {};
    return sides[i]!.reversed
      ? { sources: [to.id], targets: [from.id], reversed: true, ...fixed }
      : { sources: [from.id], targets: [to.id], reversed: false, ...fixed };
  });
  // With direction down, where tables sit across the flow decides their sides, so
  // a pass that keeps an earlier one's arrangement starts from where that one put
  // them, and ELK moves them only as far as the lines need. With direction right,
  // the sides only depend on the layer order, which reversing lines keeps, so ELK
  // stays free to line the tables up for straight lines between their headers.
  // Inside area boxes ELK 0.12.1's interactive strategies scatter the cards out of
  // their boxes, so there each pass lays out afresh, and the side rule's reruns
  // settle the sides.
  const seeded = earlier !== undefined && direction === "down" && graph.areas.length === 0;
  const layers = layerConstraints(graph.cards, graph.lines, direction);
  const graphWith = (layered: ReadonlyMap<number, "FIRST" | "LAST">) =>
    buildGraph(graph, direction, ports.byCard, shared.byCard, ends, seeded ? earlier : undefined, beside, layered);
  // Outside the try: a missing elk.bundled.js is a broken install, not a layout failure.
  const elk = createElk();
  const layoutOptions = {
    ...profile.options,
    ...(graph.areas.length > 0 ? GROUPED : {}),
    ...(seeded ? profile.keepArrangement : {}),
    "elk.direction": ELK_DIRECTION.get(direction)!,
  };
  let result: ElkNode;
  try {
    result = await elk.layout(graphWith(layers), { layoutOptions });
  } catch (error) {
    // ELK 0.12.1 can fail on some graphs with many cards in its first or last layer. Packing puts placed cards at their edges anyway.
    if (layers.size === 0) throw engineFailed(error);
    try {
      result = await elk.layout(graphWith(new Map()), { layoutOptions });
    } catch (again) {
      throw engineFailed(again);
    }
  }
  return readScene(result, graph, ends, direction);
}

/** The errors made for ELK's own failures (see `engineFailed`). */
const ENGINE_FAILURES = new WeakSet<object>();

/** The LAYOUT_FAILED error for ELK failing, as `elk.layout` threw `error`: marked as ELK's own (see `elkFailed`). */
function engineFailed(error: unknown): Error {
  const failed = layoutFailed([{ path: "$", message: `the layout engine failed: ${(error as Error)?.message ?? error}` }]);
  ENGINE_FAILURES.add(failed);
  return failed;
}

/**
 * Whether an error is ELK's own failure to lay a graph out, as its
 * compaction after layout may fail with links from a card to itself,
 * rather than a result `readScene` found mangled, which is a bug in
 * Structa.
 */
export function elkFailed(error: unknown): boolean {
  return typeof error === "object" && error !== null && ENGINE_FAILURES.has(error);
}
