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
 * Packing and line drawing run for every type, with area boxes or without,
 * and are kept only when they beat ELK's picture (see `compact.ts`);
 * otherwise the lines are drawn again round ELK's arrangement, or, last of
 * all, the diagram is drawn as ELK lays it out. So the ELK stage's passes
 * that keep lines clear of area names and on the sides of tables that face
 * are still needed. ELK's picture breaks a hard rule now and then, though:
 * then `layout()` has a second go, which may keep a picture bigger than
 * ELK's (see `layout()`). Area boxes are drawn round wherever packing puts
 * their cards (see `areas.ts`). What the stages work on is in `model.ts`,
 * the geometry they share in `geometry.ts`, and the room they keep between
 * things in `spacing.ts`. `elk.ts` is the only module that loads ELK.
 */
import { StructaError } from "../errors";
import type { BoxStep, Direction } from "../input";
import { attempts, compact, type Watch } from "./compact";
import { elkFailed, elkStage } from "./elk-stage";
import { hintsInBoxes, type BoxHints, type BoxPlan } from "./hints";
import { NO_FRAME, type Frame, type Graph, type LayoutArea, type LayoutCard, type LayoutLine, type Scene } from "./model";
import { farApart } from "./next-to";
import type { LayoutProfile } from "./profiles";
import { ranWithFlow } from "./reading-order";
import { cardsApart, keepsRules } from "./rules";

export type { Frame, LayoutArea, LayoutCard, LayoutLine, NextTo, PlacedArea, PlacedCard, PortSpan, RoutedLine, Scene } from "./model";
export { ARCHITECTURE_PROFILE, CLASS_PROFILE, ER_PROFILE, FLOW_PROFILE, type LayoutProfile } from "./profiles";

/**
 * Lays the cards and lines out, inside boxes for the areas when any are
 * given, going `direction`: ELK first, with the type's profile, then
 * packing and line drawing, which judge the picture's shape with `frame`,
 * what the picture draws round the layout (see `drawn`).
 *
 * Should that picture break a hard rule (see `keepsRules`), ELK fail with
 * its compaction after layout on, or the first go refuse a placement hint
 * it found no room to keep when there's something to repair (see
 * `repairable`), the layout has a second go, repairing (see
 * `Drawer.repair` in `compact.ts`): when ELK's cards overlap, or it
 * failed, as its compaction after layout may with links from a card to
 * itself, ELK lays the diagram out again without it. ELK failing without
 * that compaction, as with area boxes or for ER diagrams and flowcharts,
 * gets no second go. Nor does a first go that repairing couldn't have
 * changed at any step (see `Watch` in `compact.ts`) when ELK's arrangement
 * stays as it was: the second go would draw just the same, or refuse just
 * as it did. The second go's picture is given only when it keeps the hard
 * rules, so every picture that keeps them on the first go stays as it is.
 * Else the first go's picture stands, or its error: a refusal stands
 * should the second go fail too, and when ELK failed on the first go, the
 * second go's refusal of a hint is given rather than ELK's failure, which
 * would read as a bug in Structa. The scene comes back with its content's
 * top-left corner at (0, 0).
 */
export async function layout<C extends LayoutCard, L extends LayoutLine, A extends LayoutArea>(
  graph: Graph<C, L, A>,
  profile: LayoutProfile,
  direction: Direction,
  frame: Frame = NO_FRAME,
): Promise<Scene<C, L, A>> {
  const hints = hintsInBoxes(graph.cards, graph.lines, graph.areas, direction);
  // With areas, the ELK stage turns its compaction off itself (see GROUPED), so laying out again without it would change nothing.
  const compacting = graph.areas.length === 0 && (profile.options[POST_COMPACTION] ?? "NONE") !== "NONE";
  let arranged: Scene<C, L, A> | undefined;
  let failed: unknown;
  try {
    arranged = await elkStage(graph, profile, direction, hints);
  } catch (error) {
    if (!compacting || !elkFailed(error)) throw error;
    failed = error;
  }
  let first: Scene<C, L, A> | undefined;
  const watch: Watch = { differs: false };
  if (arranged) {
    try {
      first = drawn(arranged, hints, direction, frame, profile, false, watch);
      if (keepsRules(first)) return first;
    } catch (error) {
      if (!failedLayout(error)) throw error;
      // An error the second go couldn't turn into a picture stands at once, rather than every attempt running again for nothing.
      if (!repairable(arranged, compacting)) throw error;
      failed = error;
    }
  }
  let refused: unknown;
  // ELK's same arrangement, unless its cards overlap with its compaction after layout on, or it failed.
  const same = arranged && (!compacting || cardsApart(arranged)) ? arranged : undefined;
  // From it, the second go would draw just what the first did, or refuse just as it did, unless repairing could have changed a step of the first.
  if (!same || watch.differs) {
    try {
      const plain = { ...profile, options: { ...profile.options, [POST_COMPACTION]: "NONE" } };
      const again = same ?? (await elkStage(graph, plain, direction, hints));
      const repaired = drawn(again, hints, direction, frame, profile, true);
      if (keepsRules(repaired)) return repaired;
    } catch (error) {
      if (!failedLayout(error)) throw error;
      refused = error;
    }
  }
  if (first) return first;
  // ELK's crash on the first go is no bug of the input's, but a hint the second go couldn't keep is: then that refusal is given.
  if (isRefusal(refused) && !isRefusal(failed)) throw refused;
  throw failed;
}

/**
 * Whether the second go might draw a picture where the first, from ELK's
 * picture `arranged`, drew none: only when something it repairs is there
 * to repair (see `Drawer.repair` in `compact.ts`). ELK's cards overlap,
 * with its compaction after layout on, so ELK lays the diagram out again;
 * a card links to itself, so its loops are fitted round each other; ELK's
 * own picture breaks a hard rule, or leaves cards next to each other too
 * far apart, so a picture of any size may be kept; or a line with a label
 * or counts joins two cards next to each other, so room for them may open
 * between the two.
 */
function repairable(arranged: Scene<LayoutCard, LayoutLine, LayoutArea>, compacting: boolean): boolean {
  if (compacting && !cardsApart(arranged)) return true;
  const lines = arranged.lines.map(({ line }) => line);
  if (lines.some(({ from, to }) => from === to)) return true;
  const cards = arranged.cards.map(({ card }) => card);
  if (!cards.some(({ nextTo }) => nextTo !== undefined)) return !keepsRules(arranged);
  if (!keepsRules(arranged) || farApart({ ...arranged, lines }).length > 0) return true;
  const beside = (a: number, b: number) => cards[a]!.nextTo?.of === b || cards[b]!.nextTo?.of === a;
  return lines.some((line) => (line.label || line.fromLabel || line.toLabel) && beside(line.from, line.to));
}

/** Whether an error is the layout's refusal of a hint it found no room to keep (see `hintsNotKept`). */
function isRefusal(error: unknown): boolean {
  return error instanceof StructaError && error.code === "INVALID_INPUT";
}

/** ELK's option for compacting its layout once it's done, which may leave cards on top of each other. */
const POST_COMPACTION = "elk.layered.compaction.postCompaction.strategy";

/**
 * ELK's arrangement, `arranged`, packed and drawn again (see `compact`),
 * repairing or not (see `Drawer.repair` in `compact.ts`). Both stages keep
 * what the placement hints ask of them with area boxes, `hints`, worked
 * out once (see `hintsInBoxes`): ELK's own choice of the lines that run
 * back, when it keeps every hint, or else the hints' own. Should packing
 * find no picture, it tries again with the steps inside the boxes weighed
 * with the boxes together (see `HintLevels.steps`); and should neither
 * find one, it makes the next of the compact layout's attempts, the same
 * two ways (see `attempts`), so that every picture an attempt before it
 * draws stays as it is. The first attempt's error stands should none
 * draw: a refusal of the hints it found no room to keep, as INVALID_INPUT,
 * pointing at each (see `hintsNotKept`).
 */
function drawn<C extends LayoutCard, L extends LayoutLine, A extends LayoutArea>(
  arranged: Scene<C, L, A>,
  hints: BoxHints,
  direction: Direction,
  frame: Frame,
  profile: LayoutProfile,
  repair: boolean,
  watch?: Watch,
): Scene<C, L, A> {
  // ELK's own choice of the lines that run back stands when it keeps every hint.
  const ran = ranWithFlow(arranged, direction);
  const plan = hints.withElk(ran) ?? followed(hints.planned, ran);
  let failed: unknown;
  // Worked out only once a first attempt fails; `null` until then.
  let together: readonly BoxStep[] | undefined | null = null;
  for (const attempt of attempts(arranged.cards.map(({ card }) => card), arranged.lines.map(({ line }) => line))) {
    try {
      return compact(arranged, direction, frame, plan, profile.backBeside, attempt, repair, watch);
    } catch (error) {
      if (!failedLayout(error)) throw error;
      failed ??= error;
    }
    // Two boxes may each need to stretch for the same hint, through the cards beside them: then the steps weighed with the boxes together may find a picture.
    if (together === null) together = plan.together?.();
    if (!together) continue;
    try {
      return compact(arranged, direction, frame, { ...plan, steps: together }, profile.backBeside, attempt, repair, watch);
    } catch (again) {
      if (!failedLayout(again)) throw again;
    }
  }
  throw failed;
}

/** Whether an attempt failed to draw: with a hint it found no room to keep (see `hintsNotKept`), the only input the layout refuses, or a layout error. */
function failedLayout(error: unknown): boolean {
  return error instanceof StructaError && (error.code === "INVALID_INPUT" || error.code === "LAYOUT_FAILED");
}

/**
 * The hints' own plan, `planned`, but for the lines it turns round that
 * ELK's picture still runs with the flow, `ran`, as ELK does a line out of
 * a card it's asked to put in its first layer: those keep their order, as
 * ELK ran them, so packing never turns them round itself. Should packing
 * then find no picture that keeps every hint, the layout fails, rather
 * than draw a line ELK ran with the flow running back.
 */
function followed(planned: BoxPlan, ran: readonly boolean[]): BoxPlan {
  return { ...planned, turned: planned.turned.map((turn, k) => turn && !ran[k]) };
}
