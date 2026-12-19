/**
 * Layout: where every area, card and label goes, and the route each line
 * takes. `layout()` is the only way in from outside this module. It runs
 * three stages, each a sub-module of its own:
 *
 * - the ELK stage (`elk-stage/`) lays the diagram out with ELK, which decides
 *   which cards sit near which and in what order;
 * - packing (`packing/`) moves the cards closer together, keeping the
 *   reading order (`reading-order.ts`);
 * - line drawing (`line-drawing/`) routes every line again round where the
 *   cards ended up, and places the lines' labels.
 *
 * Packing and line drawing run for every type whose profile asks for them,
 * with area boxes or without, and are kept only when they beat ELK's
 * picture (see `compact.ts`); otherwise the diagram is drawn as ELK lays it
 * out. Area boxes are drawn round wherever packing puts their cards (see
 * `areas.ts`). What the stages work on is in `model.ts`, the
 * geometry they share in `geometry.ts`, and the room they keep between
 * things in `spacing.ts`. `elk.ts` is the only module that loads ELK.
 */
import type { Direction } from "../input";
import { compact } from "./compact";
import { elkStage } from "./elk-stage";
import { hintsInBoxes } from "./hints";
import { NO_FRAME, type Frame, type Graph, type LayoutArea, type LayoutCard, type LayoutLine, type Scene } from "./model";
import type { LayoutProfile } from "./profiles";

export type { Frame, LayoutArea, LayoutCard, LayoutLine, NextTo, PlacedArea, PlacedCard, PortSpan, RoutedLine, Scene } from "./model";
export { ARCHITECTURE_PROFILE, CLASS_PROFILE, ER_PROFILE, FLOW_PROFILE, type LayoutProfile } from "./profiles";

/**
 * Lays the cards and lines out, inside boxes for the areas when any are
 * given, going `direction`: ELK first, with the type's profile, then, for
 * diagrams that get the compact layout, packing and line drawing, which
 * judge the picture's shape with `frame`, what the picture draws round the
 * layout. Both keep what the placement hints ask of them with area boxes,
 * worked out once (see `hintsInBoxes`). The scene comes back with its
 * content's top-left corner at (0, 0).
 */
export async function layout<C extends LayoutCard, L extends LayoutLine, A extends LayoutArea>(
  graph: Graph<C, L, A>,
  profile: LayoutProfile,
  direction: Direction,
  frame: Frame = NO_FRAME,
): Promise<Scene<C, L, A>> {
  const plan = hintsInBoxes(graph.cards, graph.lines, graph.areas, direction);
  const arranged = await elkStage(graph, profile, direction, plan.turned);
  return profile.compact === true ? compact(arranged, direction, frame, plan, profile.backBeside) : arranged;
}
