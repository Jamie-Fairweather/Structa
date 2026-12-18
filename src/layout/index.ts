/**
 * Layout: where every area, card and label goes, and the route each line
 * takes. `layout()` is the only way in from outside this module. It runs
 * three stages, each a sub-module of its own:
 *
 * - the ELK stage (`elk-stage/`) lays the diagram out with ELK, which decides
 *   which cards sit near which and in what order;
 * - packing (`packing.ts`) moves the cards closer together;
 * - line drawing (`line-drawing.ts`) routes every line again round where the
 *   cards ended up.
 *
 * What the stages work on is in `model.ts`, and the geometry they share in
 * `geometry.ts`. `elk.ts` is the only module that loads ELK.
 */
import type { Direction } from "../input";
import { elkStage } from "./elk-stage";
import { drawLines } from "./line-drawing";
import type { Graph, LayoutArea, LayoutCard, LayoutLine, Scene } from "./model";
import { pack } from "./packing";
import type { LayoutProfile } from "./profiles";

export type { LayoutArea, LayoutCard, LayoutLine, PlacedArea, PlacedCard, PortSpan, RoutedLine, Scene } from "./model";
export { ARCHITECTURE_PROFILE, CLASS_PROFILE, ER_PROFILE, FLOW_PROFILE, type LayoutProfile } from "./profiles";

/**
 * Lays the cards and lines out, inside boxes for the areas when any are
 * given, going `direction`: ELK first, with the type's profile, then packing,
 * then line drawing. The scene comes back with its content's top-left corner
 * at (0, 0).
 */
export async function layout<C extends LayoutCard, L extends LayoutLine, A extends LayoutArea>(
  graph: Graph<C, L, A>,
  profile: LayoutProfile,
  direction: Direction,
): Promise<Scene<C, L, A>> {
  const arranged = await elkStage(graph, profile, direction);
  return drawLines(pack(arranged));
}
