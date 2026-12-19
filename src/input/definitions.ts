/**
 * The shared input definitions: the one description of the JSON format.
 * The validator (check.ts) and the JSON Schema (schema.ts) are both generated
 * from these, so they can't disagree, and the input's TypeScript types are
 * derived from them (see Checked), so those can't drift either. Every new
 * field goes here.
 */
import type { Problem } from "../errors";
import type { FaceId } from "../text";
import { THEME_NAMES } from "../theme";
import type { Reason, Way } from "./flow-levels";
import { areaChains, HintLevels, lineKinds, riseOf, type Flow, type LevelHint, type PlacedOnFlow } from "./hint-levels";

/** One kind of text, with its length limit. Limits are set here once and shown in the schema. */
export interface TextKind {
  /** Its name under `$defs` in the schema. */
  readonly name: string;
  readonly maxLength: number;
  readonly description: string;
}

const TITLE: TextKind = { name: "title", maxLength: 100, description: "the diagram's title" };
const LABEL: TextKind = { name: "label", maxLength: 100, description: "the name shown on a card" };
const DESCRIPTION: TextKind = { name: "description", maxLength: 300, description: "a sentence or two about a diagram or card" };
const LINE_LABEL: TextKind = { name: "lineLabel", maxLength: 60, description: "a short label on a line" };
/** Short, as it's drawn on one line beside a line's end. */
const END_LABEL: TextKind = { name: "endLabel", maxLength: 20, description: "a count at one end of a line, such as 1 or 0..*" };
const ROW_TEXT: TextKind = { name: "rowText", maxLength: 200, description: "one row of a card, such as a class member" };
const PARAM: TextKind = { name: "param", maxLength: 100, description: "one parameter of a method, such as packet: SeedPacket" };
const RETURN_TYPE: TextKind = { name: "returnType", maxLength: 100, description: "what a method returns, such as Loan[]" };
/** Short, as it's drawn on one line in a tag on a card's border. */
const AREA_LABEL: TextKind = { name: "areaLabel", maxLength: 40, description: "an area's name, on its cards' tags or its box" };
const COLUMN_NAME: TextKind = { name: "columnName", maxLength: 100, description: "the name of a table's column" };
const COLUMN_TYPE: TextKind = { name: "columnType", maxLength: 100, description: "the type of a table's column, such as uuid or varchar(200)" };
export const TEXT_KINDS: readonly TextKind[] = [TITLE, LABEL, DESCRIPTION, LINE_LABEL, END_LABEL, ROW_TEXT, PARAM, RETURN_TYPE, AREA_LABEL, COLUMN_NAME, COLUMN_TYPE];

/** What a change does to a card, row or line: the same words the badges show. */
export const STATUSES = ["new", "changed", "removed", "unchanged"] as const;
export type Status = (typeof STATUSES)[number];
const STATUS: ChoiceDef<Status> = { kind: "choice", values: STATUSES, later: false };

/** Which way a diagram flows: top to bottom, or left to right. */
const DIRECTIONS = ["down", "right"] as const;

/** Which status badges a diagram draws: on cards and rows, on cards only, or none. */
export const BADGE_CHOICES = ["all", "cards", "none"] as const;
export type Direction = (typeof DIRECTIONS)[number];

/**
 * Node, edge, row and area ids: letters, digits and `-_.:`. Brackets can't
 * appear, so `edges[N]` and `methods[N]` never clash with one.
 */
export const ID_PATTERN = "^[A-Za-z0-9_.:-]+$";

/** How deep areas may nest: an area with no parent is 1 level deep. */
export const MAX_AREA_DEPTH = 4;

export type Def = ObjectDef | ListDef | TextDef | IdDef | RefDef | ChoiceDef | EitherDef | BooleanDef | CountDef | ConstDef | ColorDef | FractionDef | AnyDef;

/** Node and edge ids are unique across the diagram; a row's id only within its card, and an area's among the areas. */
export interface IdDef {
  readonly kind: "id";
  readonly of: "node" | "edge" | "row" | "area";
}

export interface BooleanDef {
  readonly kind: "boolean";
}

/** A whole number from `min` to `max`. */
export interface CountDef {
  readonly kind: "count";
  readonly min: number;
  readonly max: number;
}

export interface ConstDef<V extends number = number> {
  readonly kind: "const";
  readonly value: V;
}

/** A colour written as #rrggbb, or #rgb for short. It's read as #rrggbb, in lower case. */
export interface ColorDef {
  readonly kind: "color";
}

/** A number from 0 to 1, such as how strongly something is drawn. */
export interface FractionDef {
  readonly kind: "fraction";
}

/** Anything at all, unchecked: the nodes and edges of a diagram whose type isn't known. */
export interface AnyDef {
  readonly kind: "any";
}

const BOOLEAN: BooleanDef = { kind: "boolean" };
const ANY: AnyDef = { kind: "any" };

/** What an object definition says: everything but its kind. */
interface ObjectSpec<F extends Field> {
  /** What one of these is called in messages: "node", "edge", "diagram". */
  readonly noun: string;
  /** Shown in the schema: what one of these is, and the rules it must follow that a schema can't say. */
  readonly description?: string;
  readonly fields: readonly F[];
  /** Lets other fields through unchecked. Only for a type that isn't built yet, whose fields aren't known. */
  readonly otherFields?: "allowed";
  /** Checks across its fields, run once its fields have been checked. */
  readonly rules?: readonly Rule[];
  /** Exactly one of its fields must be given: none or several is a problem. */
  readonly exactlyOne?: true;
}

/** An object, with its fields. `F` keeps each field's name and definition, for its checked type. */
export interface ObjectDef<F extends Field = Field> extends ObjectSpec<F> {
  readonly kind: "object";
}

/** An object definition built from `spec`, its fields kept in its type. */
function object<F extends Field>(spec: ObjectSpec<F>): ObjectDef<F> {
  return { kind: "object", ...spec };
}

/**
 * A check across an object's fields: given the object as checked (a field that
 * had a problem is left out) and as given, and its path, it returns the
 * problems it finds, each with a hint.
 */
export type Rule = (checked: Fields, given: Fields, path: string) => readonly Required<Problem>[];

type Fields = { readonly [name: string]: unknown };

export interface ListDef<I extends Def = Def> {
  readonly kind: "list";
  /** What the items are called in messages: "nodes", "edges". */
  readonly noun: string;
  readonly items: I;
  readonly maxItems: number;
  /** What to do about too many items. */
  readonly limitHint: string;
}

/** Plain text. It may only use characters that every face it's drawn in can draw. */
export interface TextDef {
  readonly kind: "text";
  readonly text: TextKind;
  readonly faces: readonly FaceId[];
}

/** The id of a node, or of an area. */
export interface RefDef {
  readonly kind: "ref";
  readonly to: "node" | "area";
  /**
   * A kind of node it may not name: one whose `field` is `value`. The message
   * reads `"<id>" is a <value>, and <reason>`. The schema can't say this; only
   * the validator checks it.
   */
  readonly notTo?: { readonly field: string; readonly value: string; readonly reason: string; readonly hint: string };
}

/** One of a fixed list of words. With `later`, other values are "not supported yet". */
export interface ChoiceDef<V extends string = string> {
  readonly kind: "choice";
  readonly values: readonly V[];
  readonly later: boolean;
}

/**
 * Either one of a fixed list of words, `word`, or an object, `object`: a
 * value that's an object is checked as one, and anything else as a word.
 * `hint` says how to write the object, for a value that's neither.
 */
export interface EitherDef<W extends ChoiceDef = ChoiceDef, O extends ObjectDef = ObjectDef> {
  readonly kind: "either";
  readonly word: W;
  readonly object: O;
  readonly hint: string;
}

/** A field's default, filled in when it's left out. */
type Default = string | boolean | readonly [];

/** One field of an object. `N`, `D` and `R` keep its name, its definition and whether it's required, for its object's checked type. */
export interface Field<N extends string = string, D extends Def = Def, R extends boolean = boolean> {
  readonly name: N;
  readonly def: D;
  readonly required: R;
  /** Shown in the schema, and in the hint when a required field is missing. */
  readonly description: string;
  readonly default?: Default;
  /**
   * Allowed only when every one of these conditions holds, as "about" is only
   * for notes. Such a field has no default. When several don't hold, the first
   * is the one reported.
   */
  readonly onlyWhen?: readonly Condition[];
}

/**
 * Another field of the same object, a choice, is `value`, or, with `not`,
 * isn't. An optional deciding field left out isn't `value`. `hint` says what
 * to do when a field is given without its condition.
 */
export interface Condition {
  readonly field: string;
  readonly value: string;
  readonly not?: true;
  readonly hint: string;
}

function required<const N extends string, const D extends Def>(name: N, def: D, description: string): Field<N, D, true> {
  return { name, def, required: true, description };
}

function optional<const N extends string, const D extends Def>(name: N, def: D, description: string): Field<N, D, false>;
function optional<const N extends string, const D extends Def>(
  name: N,
  def: D,
  description: string,
  defaultValue: Default,
): Field<N, D, false> & { readonly default: Default };
function optional(name: string, def: Def, description: string, defaultValue?: Default): Field {
  return defaultValue === undefined
    ? { name, def, required: false, description }
    : { name, def, required: false, description, default: defaultValue };
}

/**
 * An optional field allowed only when every condition in `onlyWhen` holds.
 * It has no default: filling one in would give the field where it isn't allowed.
 */
function conditional<const N extends string, const D extends Def>(
  name: N,
  def: D,
  description: string,
  ...onlyWhen: [Condition, ...Condition[]]
): Field<N, D, false> {
  return { ...optional(name, def, description), onlyWhen };
}

/**
 * What input that passes the definition `D` is once checked: its text tidied
 * and its defaults filled in. In an object, a field that's required or has a
 * default is always there, and any other may be left out. The input's types
 * are all derived from this.
 */
export type Checked<D extends Def> =
  D extends ObjectDef<infer F>
    ? Flat<{ readonly [P in Present<F> as P["name"]]: Checked<P["def"]> } & { readonly [P in Exclude<F, Present<F>> as P["name"]]?: Checked<P["def"]> }>
    : D extends ListDef<infer I>
      ? readonly Checked<I>[]
      : D extends ChoiceDef<infer V>
        ? V
        : D extends EitherDef<infer W, infer O>
          ? Checked<W> | Checked<O>
        : D extends ConstDef<infer V>
          ? V
          : D extends BooleanDef
            ? boolean
            : D extends CountDef | FractionDef
              ? number
              : D extends TextDef | IdDef | RefDef | ColorDef
                ? string
                : unknown;

/** The fields among `F` that are always there once checked: required, or filled in with their default. */
type Present<F> = F extends { readonly required: true } | { readonly default: unknown } ? F : never;

/** A type written out as one object, so it reads plainly where it's shown. */
export type Flat<T> = { [K in keyof T]: T[K] };

const LIMITS = { nodes: 500, edges: 1000, areas: 100 } as const;
const SPLIT_HINT = "split the diagram into smaller ones";

/**
 * The fields at the top of a diagram whose `type` is one of `types`, with
 * these nodes and edges, and `direction` as its default direction.
 */
function topFields<const T extends string, N extends Def, E extends Def>(types: readonly T[], node: N, edge: E, direction: Direction) {
  return [
    optional("version", { kind: "const", value: 1 }, "the format version; leave it out to mean the current one"),
    required("type", { kind: "choice", values: types, later: true }, "the kind of diagram"),
    optional("title", { kind: "text", text: TITLE, faces: [TITLE_FACE] }, "a title drawn at the top-left"),
    optional("description", { kind: "text", text: DESCRIPTION, faces: [DESCRIPTION_FACE] }, "a sentence or two drawn under the title"),
    optional(
      "theme",
      { kind: "choice", values: THEME_NAMES, later: false },
      "the colours to draw in; the --theme flag and render()'s theme option win over it",
      "light",
    ),
    optional(
      "direction",
      { kind: "choice", values: DIRECTIONS, later: false },
      "which way the diagram flows: top to bottom or left to right; by default right for ER diagrams, down for the others",
      direction,
    ),
    optional(
      "groupAreas",
      BOOLEAN,
      "true draws a box round each area's cards, nested as the areas are; otherwise each card shows its area as a tag",
      false,
    ),
    optional(
      "badges",
      { kind: "choice", values: BADGE_CHOICES, later: false },
      'which status badges to draw: "all" on cards and rows, "cards" on cards only, "none" at all; the colours show each status either way',
      "all",
    ),
    optional("legend", BOOLEAN, "false leaves out the legend of statuses and areas at the bottom", true),
    optional(
      "areas",
      { kind: "list", noun: "areas", items: AREA, maxItems: LIMITS.areas, limitHint: SPLIT_HINT },
      "named groupings that cards can be in, such as the parts of a system; drawn in this order",
      [],
    ),
    required(
      "nodes",
      { kind: "list", noun: "nodes", items: node, maxItems: LIMITS.nodes, limitHint: SPLIT_HINT },
      "the cards, in reading order; the order gently guides the layout",
    ),
    optional("edges", { kind: "list", noun: "edges", items: edge, maxItems: LIMITS.edges, limitHint: SPLIT_HINT }, "the lines between cards", []),
  ];
}

/**
 * One diagram type's definition: the top level of a diagram whose `type` is
 * `type`, with its nodes and edges. `direction` is its default: "right" for
 * ER, "down" for the rest. `rules` check across its nodes and areas.
 */
function diagram<const T extends string, N extends Def, E extends Def>(type: T, node: N, edge: E, direction: Direction, rules: readonly Rule[]) {
  return { type, definition: object({ noun: "diagram", rules, fields: topFields([type], node, edge, direction) }) };
}

/**
 * The fields every type shares, for a diagram whose `type` is one of
 * `types`, with its nodes and edges left unchecked. The schema's top level
 * shows these. Without known nodes, the rules across them can't be checked.
 */
export function sharedDefinition(types: readonly string[]) {
  return object({ noun: "diagram", rules: [], fields: topFields(types, ANY, ANY, "down") });
}

/**
 * The faces text fields are drawn in. src/shapes draws with these, and each
 * text field below registers the same ones, so its characters are checked
 * against the faces that really draw it.
 */
export const TITLE_FACE: FaceId = "inter-bold";
export const DESCRIPTION_FACE: FaceId = "inter-regular";
export const STEP_LABEL_FACE: FaceId = "inter-semibold";
/** Notes are asides, so their labels are lighter than the shapes'. */
export const NOTE_LABEL_FACE: FaceId = "inter-regular";
/** A card's description, muted under its label. */
export const CARD_DESCRIPTION_FACE: FaceId = "inter-regular";
export const LINE_LABEL_FACE: FaceId = "inter-regular";
/** A class line's counts, beside its ends. */
export const END_LABEL_FACE: FaceId = "inter-regular";
export const CLASS_NAME_FACE: FaceId = "inter-semibold";
/** A class's «stereotype» line. Its words are fixed, so no input is checked against it. */
export const STEREOTYPE_FACE: FaceId = "inter-regular";
/** An abstract class's name: real italics, as UML draws it. */
export const ABSTRACT_CLASS_NAME_FACE: FaceId = "inter-semibold-italic";
export const CLASS_DESCRIPTION_FACE: FaceId = "inter-regular";
export const ROW_TEXT_FACE: FaceId = "mono-regular";
/** An abstract member's text: real italics, as UML draws it. */
export const ABSTRACT_ROW_TEXT_FACE: FaceId = "mono-italic";
/** An area's name, wherever it's drawn: on a card's tag, at the top-left of its box and in the legend. */
export const AREA_LABEL_FACE: FaceId = "inter-semibold";

const AREA = object({
  noun: "area",
  description:
    `A named grouping of cards. Areas nest through "parent", at most ${MAX_AREA_DEPTH} levels deep and never in a loop, ` +
    "and each must hold a card, directly or in an area inside it. Areas have no colours.",
  fields: [
    required("id", { kind: "id", of: "area" }, "a unique id among the areas, made of letters, digits and - _ . :"),
    required(
      "label",
      { kind: "text", text: AREA_LABEL, faces: [AREA_LABEL_FACE] },
      "the area's name, shown on its cards' tags or at the top-left of its box",
    ),
    optional("parent", { kind: "ref", to: "area" }, "the id of the area this one is inside; leave it out for an outermost area"),
  ],
});

/** A card's area field, shared by every type of node. */
function areaField(description: string) {
  return optional("area", { kind: "ref", to: "area" }, description);
}

/**
 * The edges a card can be placed at: that edge of the whole picture, or,
 * with area boxes, of its own area's box. Nothing else there lies further
 * that way, though other cards may line up with it.
 */
export const PLACES = ["top", "bottom", "left", "right"] as const;
export type Place = (typeof PLACES)[number];

/**
 * The sides of another card a card can be placed next to. Each faces
 * toward one edge: a card below another is toward the bottom.
 */
export const SIDES = ["above", "below", "left", "right"] as const;
export type Side = (typeof SIDES)[number];

/** The edge each side faces toward. */
const TOWARD: Readonly<Record<Side, Place>> = { above: "top", below: "bottom", left: "left", right: "right" };

/** The side across a card from each side. */
const OPPOSITE: Readonly<Record<Side, Side>> = { above: "below", below: "above", left: "right", right: "left" };

/** How a side reads between two cards' names: "below", or "left of". */
function sideWords(side: Side): string {
  return side === "left" || side === "right" ? `${side} of` : side;
}

const NEXT_TO_DESCRIPTION =
  'Puts the card next to another, on one side of it: give one of "above", "below", "left" or "right", naming the other card. ' +
  '"below" means the card\'s top edge is below the other\'s bottom edge, the two overlap side to side by at least half the narrower one\'s width, ' +
  'and no other card or area box lies in the band between them; "above", "left" and "right" likewise. The gap between them is the usual gap ' +
  "between cards, wider only for a line's label between them or where other cards next to them need room, and the notes about either card " +
  "go with it. Each side of a card can have one card next to it; the hints can't go round in a loop; a note about a shape can't be named; " +
  "with groupAreas both cards must be in the same area; a card next to one placed at an edge, or next to such a card, can't go further " +
  "toward that edge; and lines along the flow keep their order, so the two can't be placed against a line's order, side by side when the " +
  "lines put one before the other, or apart when the lines lead from one through another card to the other, unless the lines close a loop; " +
  "nor can the hints together, through the cards next to each other and those placed at edges, put a line's cards out of order";

/** Placing a card next to another: exactly one side, naming the other card. */
const NEXT_TO = object({
  noun: "place",
  description: NEXT_TO_DESCRIPTION,
  exactlyOne: true,
  fields: [
    optional("above", { kind: "ref", to: "node" }, "the id of the card this one sits above"),
    optional("below", { kind: "ref", to: "node" }, "the id of the card this one sits below"),
    optional("left", { kind: "ref", to: "node" }, "the id of the card this one sits left of"),
    optional("right", { kind: "ref", to: "node" }, "the id of the card this one sits right of"),
  ],
});

/** A card placed next to another, as checked: one side, naming the other card's id. */
export type NextToPlace = Checked<typeof NEXT_TO>;

/**
 * Where a card is placed: at an edge, or next to another card. Every type
 * of node shares this one definition.
 */
const PLACE: EitherDef<ChoiceDef<Place>, typeof NEXT_TO> = {
  kind: "either",
  word: { kind: "choice", values: PLACES, later: false },
  object: NEXT_TO,
  hint: 'or {"below": "<id>"} to put it next to another card',
};

const PLACE_DESCRIPTION =
  'an edge, "top", "bottom", "left" or "right", puts the card at that edge of the picture, or with groupAreas of its own area\'s box: ' +
  "nothing else in it lies further that way, though other cards may line up with it, and the notes about the card go with it. " +
  "Lines that keep their cards in order along the flow (every line but a class diagram's associations, compositions, aggregations and " +
  'dependencies) still do, so going down a card such a line comes into can\'t be "top", nor one it leaves "bottom" (going right, "left" and ' +
  '"right"), unless the line closes a loop or, with groupAreas, joins it to a card outside its area. An object such as {"below": "<id>"} ' +
  "puts the card next to another instead";

/** A card's place field, shared by every type of node. */
function placeField() {
  return optional("place", PLACE, PLACE_DESCRIPTION);
}

/** The ends of an edge that keep their order along the flow: the field naming the card that comes first, then the other's. */
type OrderedEnds = readonly ["from", "to"] | readonly ["to", "from"];

/** A node as checked, for the rules on where cards are placed. */
interface CheckedPlaced {
  readonly id?: string;
  readonly area?: string;
  readonly place?: string | Partial<Record<Side, string>>;
  readonly shape?: string;
  readonly about?: string;
}

/**
 * The lines along the flow between a diagram's nodes, as `orderOf` orders
 * them, and which cards each card leads to along them: only the lines
 * `counted` says count, when it's given. A line whose ends name no node
 * was reported already, and a line from a card to itself orders nothing.
 */
function flowLines(nodes: readonly CheckedPlaced[], edges: readonly Fields[], orderOf: (edge: Fields) => OrderedEnds | undefined, counted?: ReadonlySet<number>) {
  const index = new Map<string, number>();
  nodes.forEach((node, i) => {
    if (typeof node.id === "string" && !index.has(node.id)) index.set(node.id, i);
  });
  const lines = edges.flatMap((edge, k) => {
    const ends = orderOf(edge);
    if (ends === undefined || (counted !== undefined && !counted.has(k))) return [];
    const [first, then] = [index.get(edge[ends[0]] as string), index.get(edge[ends[1]] as string)];
    return first === undefined || then === undefined || first === then ? [] : [{ k, first, then }];
  });
  const next = nodes.map(() => [] as { k: number; then: number }[]);
  for (const { k, first, then } of lines) next[first]!.push({ k, then });
  const reach = new Map<number, ReadonlySet<number>>();
  /** Every card `from` leads to along the flow, itself included. */
  const reachedFrom = (from: number): ReadonlySet<number> => {
    const known = reach.get(from);
    if (known) return known;
    const seen = new Set([from]);
    const stack = [from];
    for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
      for (const { then: n } of next[at]!) {
        if (seen.has(n)) continue;
        seen.add(n);
        stack.push(n);
      }
    }
    reach.set(from, seen);
    return seen;
  };
  /** Whether card `a` comes before card `b` along the flow: the lines lead from `a` to `b`, and not back, as they would round a loop. */
  const before = (a: number, b: number) => a !== b && reachedFrom(a).has(b) && !reachedFrom(b).has(a);
  /** The lines, by their index, along a shortest way from card `a` to card `b`: none when there's none. */
  const way = (a: number, b: number): number[] => {
    const came = new Map<number, { from: number; k: number }>();
    const queue = [a];
    for (let at = queue.shift(); at !== undefined && at !== b; at = queue.shift()) {
      for (const { k, then } of next[at]!) {
        if (then === a || came.has(then)) continue;
        came.set(then, { from: at, k });
        queue.push(then);
      }
    }
    const found: number[] = [];
    for (let at = b; at !== a; ) {
      const step = came.get(at);
      if (!step) return [];
      found.unshift(step.k);
      at = step.from;
    }
    return found;
  };
  return { index, lines, reachedFrom, before, way };
}

/**
 * A diagram's lines along the flow and its area boxes, as placement hints
 * are weighed against them (see `hint-levels.ts`), with how each line is
 * weighed, and the edges, by their index, of the lines that count: those
 * round no loop, of cards or, with area boxes, of blocks. Each card's
 * chain of areas is empty without boxes.
 */
function flowOf(checked: Fields, orderOf: (edge: Fields) => OrderedEnds | undefined, direction: Direction) {
  const nodes = (checked.nodes ?? []) as readonly CheckedPlaced[];
  const { lines } = flowLines(nodes, (checked.edges ?? []) as readonly Fields[], orderOf);
  const areas = checked.groupAreas === true ? ((checked.areas ?? []) as readonly CheckedArea[]) : [];
  const flow: Flow = { direction, chains: areaChains(areas, nodes.map((node) => node.area)), lines };
  const kinds = lineKinds(flow);
  return { flow, kinds, counted: new Set(lines.flatMap(({ k }, i) => (kinds[i] === "kept" ? [k] : []))) };
}

/**
 * A card placed at the edge the flow starts from (top going down, left
 * going right) can't have a line along the flow coming into it from a card
 * that has to be before it, and one placed at the edge the flow ends at
 * can't have a line along the flow going out to one that has to be after
 * it. Without area boxes every other card is in the way; with them, the
 * cards in the placed card's own area, at any depth. A card outside the
 * area isn't, even when it's joined to cards in the area both ways: the
 * area's box moves as one block, so one of those lines runs back, round
 * the loop they close, and the box goes after the card, or before it. A
 * line that closes a loop of lines along the flow is fine too: one line in
 * every loop runs back against the flow, as a flowchart's loop back does,
 * and that can be this one. `orderOf` says which edges keep
 * their order, and which way round; a line whose ends name no node was
 * reported already. Each placed card is reported once, at its first line in
 * the way.
 */
const placeRule =
  (orderOf: (edge: Fields) => OrderedEnds | undefined): Rule =>
  (checked) =>
    placeProblems(checked, orderOf).map(({ problem }) => problem);

/** A card placed at an edge the flow starts or ends at, with the area whose box it's at the edge of (see `PlacedOnFlow`), and the cards in its frame. */
interface PlacedInFrame extends PlacedOnFlow {
  /** Whether another card is in its frame: in its area, at any depth, with area boxes, or else any other card. */
  readonly inFrame: (other: number) => boolean;
}

/**
 * The cards placed at the edge the flow starts or ends at: top and bottom
 * going down, left and right going right. A card whose area names nothing
 * was reported already, so it's left out.
 */
function placedOnFlow(checked: Fields, direction: Direction): PlacedInFrame[] {
  const nodes = (checked.nodes ?? []) as readonly CheckedPlaced[];
  const parents = new Map<string, string | undefined>();
  for (const area of (checked.areas ?? []) as readonly CheckedArea[]) if (typeof area.id === "string" && !parents.has(area.id)) parents.set(area.id, area.parent);
  /** Whether card `other` is in `area` or an area inside it, at any depth. */
  const inArea = (other: number, area: string) => {
    const seen = new Set<string>();
    for (let a = nodes[other]!.area; a !== undefined && !seen.has(a); a = parents.get(a)) {
      if (a === area) return true;
      seen.add(a);
    }
    return false;
  };
  const boxes = checked.groupAreas === true;
  const [start, end] = direction === "down" ? ["top", "bottom"] : ["left", "right"];
  return nodes.flatMap((node, card) => {
    if (node.place !== start && node.place !== end) return [];
    const area = boxes ? node.area : undefined;
    if (area !== undefined && !parents.has(area)) return [];
    return [{ card, atStart: node.place === start, area, inFrame: (other: number) => other !== card && (area === undefined || inArea(other, area)) }];
  });
}

/** What `placeRule` finds, each problem with its card's place in the list. */
function placeProblems(checked: Fields, orderOf: (edge: Fields) => OrderedEnds | undefined): { card: number; problem: Required<Problem> }[] {
  const nodes = (checked.nodes ?? []) as readonly CheckedPlaced[];
  const direction = checked.direction as Direction | undefined;
  if (direction === undefined || !nodes.some((node) => typeof node.place === "string")) return [];
  const { lines, reachedFrom } = flowLines(nodes, (checked.edges ?? []) as readonly Fields[], orderOf);
  const [before, after] = direction === "down" ? ["above", "below"] : ["left of", "right of"];
  const name = (i: number) => JSON.stringify(nodes[i]!.id);
  const found: { card: number; problem: Required<Problem> }[] = [];
  for (const { card: x, atStart, area, inFrame } of placedOnFlow(checked, direction)) {
    const place = nodes[x]!.place as string;
    const edge = area === undefined ? `the ${place}` : `the ${place} of its area ${JSON.stringify(area)}`;
    for (const { k, first, then } of lines) {
      if ((atStart ? then : first) !== x) continue;
      const other = atStart ? first : then;
      // A line that closes a loop may run back against the flow.
      if ((reachedFrom(x).has(other) && reachedFrom(other).has(x)) || !inFrame(other)) continue;
      const side = atStart ? before : after;
      const how = `edges[${k}] puts ${name(other)} ${side} it`;
      const hint = `remove "place": lines along the flow keep their order, so ${name(other)} stays ${side} ${name(x)}`;
      found.push({ card: x, problem: { path: `nodes[${x}].place`, message: `can't put ${name(x)} at ${edge}: ${how}`, hint } });
      break;
    }
  }
  return found;
}

/** A card's hint to sit next to another, by the two cards' places in the list. */
interface NextToHint {
  readonly card: number;
  readonly side: Side;
  readonly of: number;
}

/**
 * What a card placed next to another can't ask for, each card reported
 * once, at the first thing wrong with its hint. It can't name itself, or a
 * note about a shape, which sits beside that shape; with area boxes, it
 * can't name a card in another box. Each side of a card holds one card,
 * so a hint whose side of either card another hint already holds, in the
 * order the nodes are listed, is refused; and the hints can't go round in
 * a loop, reported once, at the first card on it. A card next to one
 * placed at an edge, or next to such a card, can't go further toward that
 * edge than it. Last, lines along the flow keep their order, as `orderOf`
 * says: two cards one beside the other across the flow can't have the
 * lines put one before the other, and two next to each other along the
 * flow can't have them put the second first, nor lead from the first
 * through some other card to the second, which would have to sit between
 * them. With area boxes, each box moves as one block, so nor can the lines
 * lead from the first into a box in their area and from it to the second,
 * or across the flow, from one card into a box and from it to the other.
 * Lines round a loop may run back, so they don't count: round a loop of
 * cards, or with area boxes, of blocks, such as two boxes joined both
 * ways. Nor can the hints break the order together, through the cards
 * next to each other and the cards placed at edges: each hint, in the
 * order the nodes are listed, is weighed with the lines, the boxes, those
 * cards and the hints kept before it (see `hintLevels`). A reference that
 * names no node was reported already.
 */
const nextToRule =
  (orderOf: (edge: Fields) => OrderedEnds | undefined): Rule =>
  (checked) => {
    const nodes = (checked.nodes ?? []) as readonly CheckedPlaced[];
    const asked = nodes.flatMap((node, card) => {
      const place = node.place;
      if (typeof place !== "object") return [];
      const sides = SIDES.filter((side) => typeof place[side] === "string");
      return sides.length === 1 ? [{ card, side: sides[0]!, id: place[sides[0]!]! }] : [];
    });
    if (asked.length === 0) return [];
    const direction = checked.direction as Direction | undefined;
    // Only the lines round no loop count: of cards, or with area boxes, of blocks.
    const counted = direction === undefined ? undefined : flowOf(checked, orderOf, direction).counted;
    const { index, before, way } = flowLines(nodes, (checked.edges ?? []) as readonly Fields[], orderOf, counted);
    const areaIds = new Set(((checked.areas ?? []) as readonly CheckedArea[]).map((area) => area.id));
    const name = (i: number) => JSON.stringify(nodes[i]!.id);
    const found = new Map<number, Required<Problem>>();
    const refuse = ({ card, side, of }: NextToHint, why: string, hint: string) =>
      found.set(card, { path: `nodes[${card}].place`, message: `can't put ${name(card)} ${sideWords(side)} ${name(of)}: ${why}`, hint });

    // The card on each side of each card, as `${card}:${side}`, from the hints kept so far.
    const holder = new Map<string, number>();
    const kept: NextToHint[] = [];
    for (const { card, side, id } of asked) {
      if (id === nodes[card]!.id) {
        found.set(card, { path: `nodes[${card}].place`, message: `can't put ${name(card)} ${sideWords(side)} itself`, hint: 'name another card, or remove "place"' });
        continue;
      }
      const of = index.get(id);
      if (of === undefined) continue;
      const hint = { card, side, of };
      const [mine, theirs] = [nodes[card]!.area, nodes[of]!.area];
      if (nodes[of]!.shape === "note" && nodes[of]!.about !== undefined) {
        refuse(hint, "a note about a shape sits beside that shape", `put it ${sideWords(side)} ${JSON.stringify(nodes[of]!.about)} instead`);
      } else if (checked.groupAreas === true && mine !== theirs && [mine, theirs].every((area) => area === undefined || areaIds.has(area))) {
        const where = (area: string | undefined) => (area === undefined ? "in no area" : `in the area ${JSON.stringify(area)}`);
        refuse(hint, `with groupAreas they're in different boxes: ${name(card)} is ${where(mine)}, ${name(of)} ${where(theirs)}`, 'put them in the same area, or remove "place"');
      } else if (holder.has(`${of}:${side}`)) {
        const other = holder.get(`${of}:${side}`)!;
        refuse(hint, `${name(other)} is already ${sideWords(side)} ${name(of)}`, `put ${name(card)} ${sideWords(side)} ${name(other)} instead, or on another side of ${name(of)}`);
      } else if (holder.has(`${card}:${OPPOSITE[side]}`)) {
        const other = holder.get(`${card}:${OPPOSITE[side]}`)!;
        refuse(hint, `${name(other)} is already ${sideWords(OPPOSITE[side])} ${name(card)}`, `put ${name(card)} on another side of ${name(of)}, or remove one of the two hints`);
      } else {
        holder.set(`${of}:${side}`, card);
        holder.set(`${card}:${OPPOSITE[side]}`, of);
        kept.push(hint);
      }
    }

    // Hints that go round in a loop, each loop reported at its first card.
    const hintOf = new Map(kept.map((hint) => [hint.card, hint]));
    const looped = new Set<number>();
    for (const { card } of kept) {
      const chain: number[] = [];
      let at: number | undefined = card;
      while (at !== undefined && hintOf.has(at) && !chain.includes(at) && !looped.has(at)) {
        chain.push(at);
        at = hintOf.get(at)!.of;
      }
      if (at === undefined || !chain.includes(at)) continue;
      const loop = chain.slice(chain.indexOf(at));
      const first = Math.min(...loop);
      const from = loop.indexOf(first);
      const said = [...loop.slice(from), ...loop.slice(0, from)].map((c) => `${name(c)} is ${sideWords(hintOf.get(c)!.side)} ${name(hintOf.get(c)!.of)}`);
      refuse(hintOf.get(first)!, `the hints go round in a loop: ${said.join(", ")}`, 'remove "place" from one of them');
      for (const c of loop) looped.add(c);
    }

    /** The card at the end of `card`'s hints, next to no other: none for a card whose hints lead into a loop. */
    const rootOf = (card: number): number | undefined => {
      let at = card;
      for (let hint = hintOf.get(at); hint !== undefined; hint = hintOf.get(at)) {
        if (looped.has(at)) return undefined;
        at = hint.of;
      }
      return at;
    };
    const along = (side: Side) => (direction === "down" ? side === "above" || side === "below" : side === "left" || side === "right");
    const [ahead, behind] = direction === "down" ? ["above", "below"] : ["left of", "right of"];
    const levels = direction === undefined ? undefined : hintLevels(checked, orderOf, direction, hintOf);
    const through = (ks: readonly number[]) => (ks.length === 1 ? `edges[${ks[0]}]` : `${ks.slice(0, -1).map((k) => `edges[${k}]`).join(", ")} and edges[${ks.at(-1)}]`);
    /** How the lines put card `a` before card `b`. */
    const order = (a: number, b: number) => {
      const ks = way(a, b);
      return ks.length === 1 ? `edges[${ks[0]}] puts ${name(a)} ${ahead} ${name(b)}` : `${name(a)} is ${ahead} ${name(b)} along the lines, through ${through(ks)}`;
    };
    // The hints the lines alone don't refuse, to weigh together last.
    const weighed: NextToHint[] = [];
    for (const hint of kept) {
      const { card, side, of } = hint;
      if (looped.has(card)) continue;
      const root = rootOf(card);
      const edge = root === undefined ? undefined : nodes[root]!.place;
      if (root !== undefined && edge === TOWARD[side]) {
        const at = root === of ? `${name(of)} is placed at the ${edge}` : `${name(of)} is next to ${name(root)}, which is placed at the ${edge}`;
        refuse(hint, `${at}, so no card next to it can go further that way`, `put ${name(card)} on another side of ${name(of)}, or remove "place" from ${name(root)}`);
        continue;
      }
      if (direction === undefined || levels === undefined) continue;
      /** How to fix a box between the two cards: take a card the lines join out of its area. */
      const takeOut = (box: { area: string; cards: string }) => `remove "place", or take ${box.cards} out of the area ${box.area}`;
      if (along(side)) {
        const [first, then] = side === "below" || side === "right" ? [of, card] : [card, of];
        const between = nodes.findIndex((_, w) => w !== card && w !== of && before(first, w) && before(w, then));
        const box = levels.boxBetween(first, then, 1);
        if (before(then, first)) {
          refuse(hint, order(then, first), `remove "place": lines along the flow keep their order, so ${name(then)} stays ${ahead} ${name(first)}`);
        } else if (between >= 0) {
          const why = `${name(between)} comes between them along the lines, through ${through([...way(first, between), ...way(between, then)])}`;
          refuse(hint, why, `put ${name(card)} ${sideWords(side)} ${name(between)} instead, or remove "place"`);
        } else if (box) {
          refuse(hint, `the lines put the area ${box.area} between them, and its box moves as one block: ${box.lines}`, takeOut(box));
        }
      } else {
        const pair = before(card, of) ? ([card, of] as const) : before(of, card) ? ([of, card] as const) : undefined;
        const [box, after] = [levels.boxBetween(card, of, 0), levels.boxBetween(of, card, 0)];
        if (pair) {
          refuse(hint, `${order(...pair)}, so they can't sit side by side`, `put ${name(card)} ${pair[0] === card ? ahead : behind} ${name(of)} instead: lines along the flow keep their order`);
        } else if (box ?? after) {
          const [a, b, found] = box ? [card, of, box] : [of, card, after!];
          refuse(hint, `the lines put the area ${found.area} ${behind} ${name(a)} and ${ahead} ${name(b)}, and its box moves as one block, so they can't sit side by side: ${found.lines}`, takeOut(found));
        }
      }
      if (!found.has(card)) weighed.push(hint);
    }
    // Last, each hint with the lines, the boxes, the edges and the hints kept before it: together they mustn't break the order.
    if (direction !== undefined && levels !== undefined) {
      for (const [card, clash] of levels.weigh(weighed.map(({ card, side, of }) => ({ card, of, rise: riseOf(side, direction) })))) refuse(hintOf.get(card)!, clash.why, clash.hint);
    }
    return [...found].sort(([a], [b]) => a - b).map(([, problem]) => problem);
  };

/**
 * The levels along the flow that the lines, the area boxes and the cards
 * placed at edges put cards at (see `HintLevels`), for weighing the hints
 * to sit next to another card: `weigh` says why each that can't hold
 * can't, in words, and `boxBetween` names an area box the lines alone put
 * between two cards, in words. Lines round a loop of cards, or with area
 * boxes of blocks, may run back, so they don't count, nor do cards placed
 * at edges that `placeRule` refuses. Should the cards placed at edges
 * together break the order, which `placeRule` doesn't look for, they're
 * left out too, so only the lines, the boxes and the hints are weighed.
 */
function hintLevels(checked: Fields, orderOf: (edge: Fields) => OrderedEnds | undefined, direction: Direction, hints: ReadonlyMap<number, NextToHint>) {
  const nodes = (checked.nodes ?? []) as readonly CheckedPlaced[];
  const refused = new Set(placeProblems(checked, orderOf).map(({ card }) => card));
  const { flow, kinds } = flowOf(checked, orderOf, direction);
  const placed = placedOnFlow(checked, direction).filter(({ card }) => !refused.has(card));
  // What orders the cards inside each area's box: every hint, as the hints are all kept when the diagram is drawn.
  const inner = [...hints.values()].map(({ card, side, of }) => ({ card, of, rise: riseOf(side, direction) }));
  const bare = new HintLevels(flow, kinds, placed, inner);
  const lines = new HintLevels(flow, kinds, placed, inner, false);

  const name = (i: number) => JSON.stringify(nodes[i]!.id);
  const [ahead, behind, level] = direction === "down" ? ["above", "below", "beside"] : ["left of", "right of", "level with"];
  const said = (why: Reason): string | undefined => {
    switch (why.kind) {
      case "line":
        return `edges[${why.k}] puts ${name(why.first)} ${ahead} ${name(why.then)}`;
      case "next to": {
        const hint = hints.get(why.card)!;
        return `${name(hint.card)} is ${sideWords(hint.side)} ${name(hint.of)}`;
      }
      case "edge":
        return `${name(why.card)} is placed at the ${nodes[why.card]!.place as string}`;
      case "box":
        return `${name(why.entry)} and ${name(why.exit)} are in the area ${JSON.stringify(why.area)}, whose box moves as one block`;
      case "frame":
        return undefined;
    }
  };
  /** The reasons along some ways, in words, each once. */
  const because = (...ways: Way[]) => {
    const words = [...new Set(ways.flatMap((way) => way.why.flatMap((why) => said(why) ?? [])))];
    return words.length === 1 ? words[0]! : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
  };
  /** The areas whose boxes a way runs through, each once. */
  const boxesOn = (way: Way) => [...new Set(way.why.flatMap((why) => (why.kind === "box" ? [why.area] : [])))];
  const KEEP = "lines along the flow keep their order";
  type Clash = { why: string; hint: string };
  /**
   * Why card `card` can't sit `rise` levels after card `of` beside what
   * `levels` holds, one level after, or before for -1, or level with it for
   * 0, and how to fix it: none when it can.
   */
  const clashIn = (levels: HintLevels, { card, of, rise }: LevelHint): Clash | undefined => {
    const after = levels.furthest(of, card);
    const before = levels.furthest(card, of);
    const [c, o] = [name(card), name(of)];
    const told = (where: string, way: Way) => {
      const also = boxesOn(way).length === 0 ? "" : ", and an area's box moves as one block";
      return { why: `the lines and hints already put ${c} ${where}: ${because(way)}`, hint: `remove "place", or another hint it names: ${KEEP}${also}` };
    };
    if (after && after.rise > rise) return told(rise === 1 ? `more than one card ${behind} ${o}` : after.rise >= 1 ? `${behind} ${o}` : `${level} ${o} or ${behind} it`, after);
    if (before && before.rise > -rise) return told(rise === -1 ? `more than one card ${ahead} ${o}` : before.rise >= 1 ? `${ahead} ${o}` : `${level} ${o} or ${ahead} it`, before);
    return undefined;
  };
  /** The levels with the first `count` of `added` in them. */
  const withFirst = (added: readonly LevelHint[], count: number) => {
    const levels = bare.copy();
    for (const hint of added.slice(0, count)) levels.add(hint);
    return levels;
  };
  /**
   * With area boxes, the first of the hints `added` to `levels`, in order,
   * that leaves the layout unable to break the loops of lines beside those
   * before it (see `boxesForHints`), with why in words and how to fix it:
   * none when the loops can all be broken, or even without hints they
   * can't. Breaking the loops takes long, so it's tried once with every
   * hint, and only when that's stuck, with fewer, halving the hints to look
   * through each time.
   */
  const firstStuck = (levels: HintLevels, added: readonly LevelHint[]): { card: number; clash: Clash } | undefined => {
    if (!levels.breaksLoops || added.length === 0 || !levels.settle().stuck || bare.settle().stuck) return undefined;
    // Without the hints before `low` the loops can be broken, and with those before `high` they can't.
    let [low, high] = [0, added.length];
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2);
      if (withFirst(added, middle).settle().stuck) high = middle;
      else low = middle;
    }
    const stuck = withFirst(added, high).settle().stuck!;
    const why = `the lines round a loop can't all run back where they'd need to: ${because({ rise: 0, why: stuck })}`;
    return { card: added[high - 1]!.card, clash: { why, hint: `remove "place", or another hint it names: ${KEEP}, and an area's box moves as one block` } };
  };
  return {
    /**
     * Why each of `hints`, in order, can't hold, by its card, in words, and
     * how to fix it: each is weighed with the lines, the boxes, the edges
     * and the hints kept before it, so together they don't break the order.
     * A hint that leaves the layout unable to break the loops of lines is
     * refused too; then the hints are weighed again without it, as those
     * after it were weighed with it.
     */
    weigh(hints: readonly LevelHint[]): Map<number, Clash> {
      const blamed = new Map<number, Clash>();
      for (;;) {
        const levels = bare.copy();
        const clashes = new Map(blamed);
        const added: LevelHint[] = [];
        for (const hint of hints) {
          const clash = blamed.has(hint.card) ? undefined : clashIn(levels, hint);
          if (clash) clashes.set(hint.card, clash);
          if (clash || blamed.has(hint.card)) continue;
          levels.add(hint);
          added.push(hint);
        }
        const stuck = firstStuck(levels, added);
        if (!stuck) return clashes;
        blamed.set(stuck.card, stuck.clash);
      }
    },
    /**
     * An area box that the lines alone put after card `first` and before
     * card `then`, so they're more than `most` levels apart, in words: the
     * area, the lines that put it there, and the cards in it they join,
     * either of which taken out of it would let it go elsewhere. None when
     * there's none.
     */
    boxBetween(first: number, then: number, most: number): { area: string; lines: string; cards: string } | undefined {
      const way = lines.boxBetween(first, then, most);
      const box = way?.why.find((why) => why.kind === "box");
      if (!way || box?.kind !== "box") return undefined;
      const others = way.why.filter((why) => why !== box);
      return { area: JSON.stringify(box.area), lines: because({ ...way, why: others }), cards: `${name(box.entry)} or ${name(box.exit)}` };
    },
  };
}

/** An area as checked: a field that had a problem is missing. */
interface CheckedArea {
  readonly id?: string;
  readonly parent?: string;
}

const VALID_ID = new RegExp(ID_PATTERN);

/**
 * Areas nest in a tree, at most MAX_AREA_DEPTH levels deep, and every area
 * holds a card, directly or through the areas inside it. A parent that names
 * no area was reported already, so here its area has no parent; a loop is
 * reported once, at the first of its areas.
 */
const areaRule: Rule = (checked, given) => {
  const areas = (checked.areas ?? []) as readonly CheckedArea[];
  // The first area with each id: a repeated id was reported already.
  const index = new Map<string, number>();
  areas.forEach((area, i) => {
    if (typeof area.id === "string" && !index.has(area.id)) index.set(area.id, i);
  });
  const parentOf = (i: number) => {
    const parent = areas[i]!.parent;
    return parent === undefined ? undefined : index.get(parent);
  };

  // Each problem with the area it's about, and its place among that area's problems.
  const found: { at: number; order: number; problem: Required<Problem> }[] = [];
  // Each area's depth, or null when its parents loop or lead into a loop.
  const depths = new Map<number, number | null>();
  areas.forEach((_, start) => {
    // Up through the parents until an area whose depth is known, the top, or an area seen on the way.
    const chain: number[] = [];
    let i: number | undefined = start;
    while (i !== undefined && !depths.has(i) && !chain.includes(i)) {
      chain.push(i);
      i = parentOf(i);
    }
    let depth: number | null = i === undefined ? 0 : (depths.get(i) ?? null);
    if (i !== undefined && chain.includes(i)) {
      // The chain came back round to an area on it: from there on, it's a loop.
      const loop = chain.splice(chain.indexOf(i));
      const first = Math.min(...loop);
      const from = loop.indexOf(first);
      const names = [...loop.slice(from), ...loop.slice(0, from), first].map((j) => JSON.stringify(areas[j]!.id));
      const hint = "give one of them no parent, or a parent outside the loop";
      found.push({ at: first, order: 0, problem: { path: `areas[${first}].parent`, message: `the areas' parents go round in a loop: ${names.join(" → ")}`, hint } });
      for (const j of loop) depths.set(j, null);
      depth = null;
    }
    // Back down from the top, so each area is one level deeper than its parent.
    for (const j of chain.reverse()) {
      depth = depth === null ? null : depth + 1;
      depths.set(j, depth);
      // Only the first area too deep: those inside it move up with it.
      if (depth !== MAX_AREA_DEPTH + 1) continue;
      const message = `puts ${JSON.stringify(areas[j]!.id)} ${depth} levels deep; areas nest at most ${MAX_AREA_DEPTH} levels`;
      found.push({ at: j, order: 0, problem: { path: `areas[${j}].parent`, message, hint: "give it a parent higher up, or no parent" } });
    }
  });

  // Without a list of nodes, which areas hold cards isn't known.
  if (Array.isArray(given.nodes)) {
    const held = new Set<number>();
    for (const node of (checked.nodes ?? []) as readonly { readonly area?: unknown }[]) {
      let i = typeof node.area === "string" ? index.get(node.area) : undefined;
      while (i !== undefined && !held.has(i)) {
        held.add(i);
        i = parentOf(i);
      }
    }
    for (const [id, i] of index) {
      // An area whose id isn't valid was reported already, and can't be named.
      if (held.has(i) || !VALID_ID.test(id)) continue;
      const message = `${JSON.stringify(id)} has no cards, in it or in the areas inside it`;
      found.push({ at: i, order: 1, problem: { path: `areas[${i}]`, message, hint: `put a card in it with "area": ${JSON.stringify(id)}, or remove it` } });
    }
  }
  return found.sort((a, b) => a.at - b.at || a.order - b.order).map((f) => f.problem);
};

export const COMPONENT_LABEL_FACE: FaceId = "inter-semibold";
/** A component card's kind word, beside its icon. Its words are fixed, so no input is checked against it. */
export const KIND_WORD_FACE: FaceId = "inter-regular";
export const TABLE_NAME_FACE: FaceId = "inter-semibold";
export const TABLE_DESCRIPTION_FACE: FaceId = "inter-regular";
export const COLUMN_NAME_FACE: FaceId = "mono-regular";
export const COLUMN_TYPE_FACE: FaceId = "mono-regular";

/**
 * The flowchart shapes: start and end are pills, a step a rounded box, a
 * decision a diamond, io (input or output) a slanted box, a subprocess a box
 * with double side bars, and a note an aside with a folded corner.
 */
export const FLOW_SHAPES = ["start", "end", "step", "decision", "io", "subprocess", "note"] as const;
export type FlowShape = (typeof FLOW_SHAPES)[number];

/** A node as checked, for the rules across a flowchart's nodes. */
interface CheckedFlowNode {
  readonly id?: string;
  readonly shape?: string;
  readonly about?: string;
  readonly area?: string;
}

/**
 * With area boxes, a note about a shape is in that shape's box, so it can
 * only name the same area. A reference that names nothing, or the wrong kind
 * of node, was reported already. Tags don't nest, so without boxes a note
 * can name any area.
 */
const noteAreaRule: Rule = (checked) => {
  if (checked.groupAreas !== true) return [];
  const nodes = (checked.nodes ?? []) as readonly CheckedFlowNode[];
  const areas = new Set(((checked.areas ?? []) as readonly CheckedArea[]).map((area) => area.id));
  const byId = new Map<string, CheckedFlowNode>();
  for (const node of nodes) if (typeof node.id === "string" && !byId.has(node.id)) byId.set(node.id, node);
  return nodes.flatMap((note, i) => {
    if (note.shape !== "note" || note.about === undefined || note.area === undefined || !areas.has(note.area)) return [];
    const shape = byId.get(note.about);
    if (shape === undefined || shape.shape === "note" || shape.area === note.area) return [];
    if (shape.area !== undefined && !areas.has(shape.area)) return [];
    const about = JSON.stringify(note.about);
    const area = JSON.stringify(note.area);
    const where = shape.area === undefined ? "no area" : JSON.stringify(shape.area);
    const hint = shape.area === undefined ? `leave "area" out, or put ${about} in ${area} too` : `leave "area" out, or make it ${where}`;
    const message = `with groupAreas, a note is in the area of the shape it's about, and ${about} is in ${where}`;
    return [{ path: `nodes[${i}].area`, message, hint }];
  });
};

/**
 * A note about a shape sits beside that shape, and goes wherever the shape
 * is placed, so it can't be placed itself. A note about nothing can.
 */
const notePlaceRule: Rule = (checked) =>
  ((checked.nodes ?? []) as readonly (CheckedFlowNode & { readonly place?: string })[]).flatMap((note, i) => {
    if (note.shape !== "note" || note.about === undefined || note.place === undefined) return [];
    const message = "a note about a shape sits beside it, so it can't be placed itself";
    return [{ path: `nodes[${i}].place`, message, hint: `remove "place", or put it on ${JSON.stringify(note.about)}: its notes go with it` }];
  });

const FLOW_NODE = object({
  noun: "node",
  fields: [
    required("id", { kind: "id", of: "node" }, "a unique id made of letters, digits and - _ . :"),
    required("label", { kind: "text", text: LABEL, faces: [STEP_LABEL_FACE, NOTE_LABEL_FACE] }, "the text shown in the shape"),
    optional(
      "description",
      { kind: "text", text: DESCRIPTION, faces: [CARD_DESCRIPTION_FACE] },
      "a sentence or two drawn smaller under the label, and shown in the tooltip",
    ),
    areaField("the id of the area the shape is in; with groupAreas, a note about a shape is in that shape's area, so it can leave this out"),
    placeField(),
    optional("status", STATUS, "what the change does to this card; leave it out for no status"),
    required("shape", { kind: "choice", values: FLOW_SHAPES, later: false }, "the shape drawn"),
    conditional(
      "about",
      {
        kind: "ref",
        to: "node",
        notTo: {
          field: "shape",
          value: "note",
          reason: "a note can only be about a shape that isn't a note",
          hint: "use the id of a shape that isn't a note",
        },
      },
      "notes only: the id of the shape the note is about, joined to it by a dotted line; without it the note floats near the chart",
      { field: "shape", value: "note", hint: 'remove "about", or make this node a note' },
    ),
  ],
});

/** Lines join shapes; a note is joined to its shape by its own "about" instead. */
const LINE_END: RefDef = {
  kind: "ref",
  to: "node",
  notTo: {
    field: "shape",
    value: "note",
    reason: "lines can't start or end at a note",
    hint: 'point the note at a shape with "about" instead',
  },
};

/**
 * A line: its ends are checked by `end` and described with `endNote` after
 * them, and `extra` fields follow the shared ones. `description` says what
 * the schema can't.
 */
function edge<X extends Field = never>(end: RefDef, endNote: string, extra: readonly X[], description?: string) {
  return object({
    noun: "edge",
    ...(description === undefined ? {} : { description }),
    fields: [
      optional("id", { kind: "id", of: "edge" }, "a unique id; without one the line is known as edges[N]"),
      required("from", end, `the id of the node the line starts at${endNote}`),
      required("to", end, `the id of the node the line ends at${endNote}`),
      optional("label", { kind: "text", text: LINE_LABEL, faces: [LINE_LABEL_FACE] }, "a short label drawn in a pill on the line"),
      optional("status", STATUS, "what the change does to this line, shown by its colour; leave it out for no status"),
      optional("emphasis", BOOLEAN, "true draws the line thicker, to point out the main path", false),
      ...extra,
    ],
  });
}

/** The definition of what every type's edges share, with no fields of their own. */
export type SharedEdgeDefinition = ReturnType<typeof edge<never>>;

const FLOW_EDGE = edge(LINE_END, ", which can't be a note", []);

/** What kind of class a card is, drawn as a «…» line above its name. */
export const STEREOTYPES = ["interface", "abstract", "enum", "record"] as const;

/** Who can use a class member, drawn before its text as + - # ~. */
export const VISIBILITIES = ["public", "private", "protected", "package"] as const;

/** A class's lists of members, in the order they're drawn. */
export const MEMBER_SECTIONS = ["properties", "methods"] as const;

/** An enum's one list of rows, which it has instead of members. */
export const ENUM_SECTIONS = ["values"] as const;

/** Every list of a class card's rows. A card has either members or values. */
export const CLASS_SECTIONS = [...MEMBER_SECTIONS, ...ENUM_SECTIONS] as const;

export type ClassSection = (typeof CLASS_SECTIONS)[number];

/** What a field only an enum, or only a class that isn't one, may have. */
const ENUM: Condition = { field: "stereotype", value: "enum", hint: 'add "stereotype": "enum", or list the rows in properties and methods' };
const NOT_ENUM: Condition = { field: "stereotype", value: "enum", not: true, hint: "list an enum's rows in values" };

/** How many rows a card leaves out on purpose. */
const MORE: CountDef = { kind: "count", min: 1, max: 9999 };

/** The most rows one card may have, all its sections together. */
const ROWS_PER_CARD = 100;
const ROWS_HINT = 'split the class, or leave dull members out and count them with "more"';

/** A card's rows as checked: a section that had a problem may be missing, and a row that had one is `{}`. */
type CheckedRows = { readonly status?: Status } & {
  readonly [section: string]: readonly { readonly status?: Status }[] | undefined;
};

/** What to do about a row whose status differs from its card's. A changed card can hold rows of any status. */
const ROW_STATUS_HINTS = new Map<Status, string>([
  ["new", 'leave it out, as rows in a new card are new, or make the card "changed"'],
  ["removed", 'leave it out, as rows in a removed card are removed, or make the card "changed"'],
  ["unchanged", 'make the card "changed", or leave the row\'s status out'],
]);

/**
 * A card's rows, in these lists of it, can't contradict it: a new or removed
 * card's rows can only have its status, an unchanged card's rows can only be
 * unchanged, and a card whose rows have a status needs one of its own.
 */
const rowStatusRule = (sections: readonly string[]): Rule => (checked, given, path) => {
  const card = checked as CheckedRows;
  // A card status that isn't valid was reported already; judging its rows against nothing would only add noise.
  if (given.status !== undefined && card.status === undefined) return [];
  const rows = sections.flatMap((section) =>
    (card[section] ?? []).flatMap((row, i) => (row.status === undefined ? [] : [{ status: row.status, path: `${path}.${section}[${i}].status` }])),
  );
  if (card.status === undefined) {
    if (rows.length === 0) return [];
    const hint = 'give the card a status, such as "changed", or take the statuses off its rows';
    return [{ path: `${path}.status`, message: "missing: a card needs a status when any of its rows has one", hint }];
  }
  const hint = ROW_STATUS_HINTS.get(card.status);
  if (hint === undefined) return [];
  const article = card.status === "unchanged" ? "an" : "a";
  return rows
    .filter((row) => row.status !== card.status)
    .map((row) => ({ path: row.path, message: `a row in ${article} ${card.status} card can't be "${row.status}"`, hint }));
};

/**
 * At most ROWS_PER_CARD rows in a card, every section together. A section over
 * it alone was reported already, and so was one the card can't have, which
 * isn't counted.
 */
const rowLimitRule: Rule = (checked, _given, path) => {
  const card = checked as CheckedRows;
  const counts = CLASS_SECTIONS.map((section) => card[section]?.length ?? 0);
  const total = counts.reduce((sum, n) => sum + n, 0);
  if (counts.some((n) => n > ROWS_PER_CARD) || total <= ROWS_PER_CARD) return [];
  return [{ path, message: `has ${total} rows; the limit is ${ROWS_PER_CARD} per card`, hint: ROWS_HINT }];
};

const MEMBER_TEXT = "the member as you'd write it, such as a name and type or a signature";
const METHOD_TEXT = 'the method as you\'d write it, such as a signature, or its name alone when it has "params" or "returns"';
const VALUE_TEXT = "the value as you'd write it, such as a constant's name";

/** The most params one method may list. */
const PARAMS_PER_METHOD = 20;

/** One row of a class: a property, a method or an enum value, called `noun` in messages, its text described by `text`. */
function classRow(section: ClassSection, noun: string, text: string) {
  const rowFace = { faces: [ROW_TEXT_FACE, ABSTRACT_ROW_TEXT_FACE] } as const;
  const shared = [
    required("text", { kind: "text", text: ROW_TEXT, ...rowFace }, text),
    optional("id", { kind: "id", of: "row" }, `an id unique within the card; without one the row is known as ${section}[N]`),
    optional("visibility", { kind: "choice", values: VISIBILITIES, later: false }, "drawn before the text: + public, - private, # protected, ~ package"),
    optional("static", BOOLEAN, "true underlines the row's text", false),
    optional("abstract", BOOLEAN, "true draws the row's text in italics", false),
    optional("status", STATUS, "what the change does to this row; leave it out for no status"),
  ] as const;
  return object({
    noun,
    ...(section === "methods" ? { rules: [signatureRule] } : {}),
    fields: [
      ...shared,
      // Only a method has params and a return type; the rule above keeps its text to the name then.
      ...(section === "methods"
        ? ([
            optional(
              "params",
              {
                kind: "list",
                noun: "params",
                items: { kind: "text", text: PARAM, ...rowFace },
                maxItems: PARAMS_PER_METHOD,
                limitHint: "group some into one param, such as an options object",
              },
              'the method\'s params, in order, each as you\'d write it, such as "packet: SeedPacket". With params, "text" is the name alone; ' +
                "the signature is drawn on one line when it fits, otherwise one param per line, as code is. [] draws name()",
            ),
            optional(
              "returns",
              { kind: "text", text: RETURN_TYPE, ...rowFace },
              'what the method returns, drawn after its params as ": Loan". With it, "text" is the name alone',
            ),
          ] as const)
        : []),
    ],
  });
}

/**
 * A method written with params or a return type has its name alone as its
 * text: Structa draws the brackets, so text that has its own would draw them twice.
 */
const signatureRule: Rule = (checked, given, path) => {
  if (given.params === undefined && given.returns === undefined) return [];
  if (typeof checked.text !== "string" || !checked.text.includes("(")) return [];
  return [
    {
      path: `${path}.text`,
      message: 'is the method\'s name alone when it has "params" or "returns", so it can\'t have "("',
      hint: 'write just the name, such as "borrow", and list what goes in the brackets in "params"',
    },
  ];
};

/** What a class must follow, which a schema can't say: how its rows' statuses agree with its own, and how many rows it may have. */
const CLASS_RULES =
  `Its rows' statuses must agree with its own: a row in a new or removed card can only have the card's status, and takes it when it has none; ` +
  `a row in an unchanged card can only be unchanged; and a card needs a status when any of its rows has one. ` +
  `A card has at most ${ROWS_PER_CARD} rows, all its lists together.`;

/**
 * The fields of a class card beyond a node's own: its stereotype, its
 * abstract flag, its rows and its "more" count. In a class diagram every node
 * has them; in an architecture diagram only a class, so there `onlyClasses`
 * makes each one need "kind": "class" too.
 *
 * Each is typed as a field that may be left out, as it may be wherever it
 * needs a condition. Only a class diagram's abstract flag, which has a
 * default there, is in fact always there; reading a class fills it in anyway.
 */
function classCardFields(onlyClasses: boolean) {
  const field = <const N extends string, const D extends Def>(
    name: N,
    def: D,
    description: string,
    own: readonly Condition[],
    defaultValue?: Default,
  ): Field<N, D, false> => {
    const onlyWhen = [
      ...(onlyClasses ? [{ field: "kind", value: "class", hint: `remove "${name}", or make this node "kind": "class"` }] : []),
      ...own,
    ];
    const [first, ...rest] = onlyWhen;
    if (first) return conditional(name, def, `${description}${onlyClasses ? '. Only for "kind": "class"' : ""}`, first, ...rest);
    return defaultValue === undefined ? optional(name, def, description) : optional(name, def, description, defaultValue);
  };
  const rows = (section: ClassSection, noun: string, text: string): ListDef<ReturnType<typeof classRow>> => ({
    kind: "list",
    noun: section,
    items: classRow(section, noun, text),
    maxItems: ROWS_PER_CARD,
    limitHint: ROWS_HINT,
  });
  return [
    field("stereotype", { kind: "choice", values: STEREOTYPES, later: false }, "what kind of class this is, drawn as a «…» line above the name", []),
    field("abstract", BOOLEAN, 'true draws the name in italics, as stereotype "abstract" does, without the «abstract» line', [], false),
    field("properties", rows("properties", "property", MEMBER_TEXT), "the class's properties, in order; leave it out for none. Not for an enum", [NOT_ENUM]),
    field(
      "methods",
      rows("methods", "method", METHOD_TEXT),
      "the class's methods, in order, drawn under the properties; leave it out for none. Not for an enum",
      [NOT_ENUM],
    ),
    field("values", rows("values", "value", VALUE_TEXT), 'an enum\'s values, in order; leave it out for none. Only with "stereotype": "enum"', [ENUM]),
    field("more", MORE, 'how many members or values were left out on purpose, drawn as a muted "… N more" row', []),
  ];
}

/** The names of a class card's own fields. */
export type ClassCardField = ReturnType<typeof classCardFields>[number]["name"];

const CLASS_NODE = object({
  noun: "node",
  description: `One class. An enum (stereotype "enum") lists values instead of properties and methods, and only an enum has values. ${CLASS_RULES}`,
  rules: [rowStatusRule(CLASS_SECTIONS), rowLimitRule],
  fields: [
    required("id", { kind: "id", of: "node" }, "a unique id made of letters, digits and - _ . :"),
    required("label", { kind: "text", text: LABEL, faces: [CLASS_NAME_FACE, ABSTRACT_CLASS_NAME_FACE] }, "the class name"),
    optional(
      "description",
      { kind: "text", text: DESCRIPTION, faces: [CLASS_DESCRIPTION_FACE] },
      "a short sentence drawn under the name",
    ),
    areaField("the id of the area the class is in"),
    placeField(),
    optional("status", STATUS, "what the change does to this card; leave it out for no status"),
    ...classCardFields(false),
  ],
});

/** The relationships a class line can show, as UML draws them. */
export const CLASS_EDGE_KINDS = ["inherits", "implements", "composition", "aggregation", "association", "dependency"] as const;

/** The kinds of line whose `to` is the parent of its `from`: drawn before it, and never in a loop. */
export const PARENT_KINDS: ReadonlySet<string> = new Set<(typeof CLASS_EDGE_KINDS)[number]>(["inherits", "implements"]);

const CLASS_EDGE_RULES =
  'One relationship between two classes, drawn as UML draws it. For inherits and implements, "from" is the child and "to" the parent: ' +
  "a hollow triangle points at the parent, which is drawn before its children, and these lines can't go round in a loop. " +
  'For composition and aggregation, "from" is the owner, which gets the diamond. A dependency, and a directed association, ' +
  'point an arrow at "to". Implements and dependency lines are dashed.';

const CLASS_EDGE = edge(
  { kind: "ref", to: "node" },
  "",
  [
    required("kind", { kind: "choice", values: CLASS_EDGE_KINDS, later: false }, "the relationship the line shows"),
    optional(
      "fromLabel",
      { kind: "text", text: END_LABEL, faces: [END_LABEL_FACE] },
      'a count drawn beside the line where it leaves "from", such as 1 or 0..*',
    ),
    optional(
      "toLabel",
      { kind: "text", text: END_LABEL, faces: [END_LABEL_FACE] },
      'a count drawn beside the line where it reaches "to", such as 1 or 0..*',
    ),
    conditional(
      "directed",
      BOOLEAN,
      'associations only: true draws an arrow at "to", the class the association is navigable to',
      { field: "kind", value: "association", hint: 'remove "directed", or make the line an association' },
    ),
  ],
  CLASS_EDGE_RULES,
);

/** A class line as checked, for the rule across a class diagram's lines. */
interface CheckedClassEdge {
  readonly from?: string;
  readonly to?: string;
  readonly kind?: string;
}

/**
 * A class can't be its own parent, even through other classes: inherits and
 * implements lines never go round in a loop. The lines are taken in the
 * order listed, and one is reported when it closes a loop with those before
 * it that weren't reported, so each loop is reported once, at the last of
 * its lines, and removing every line reported leaves no loop. A line whose
 * end names no node, or whose kind isn't valid, was reported already.
 */
const parentLoopRule: Rule = (checked) => {
  const nodes = new Set(((checked.nodes ?? []) as readonly { readonly id?: unknown }[]).map((node) => node.id));
  // Each class's parents, through the lines kept so far, in the order listed.
  const parents = new Map<string, string[]>();
  const found: Required<Problem>[] = [];
  ((checked.edges ?? []) as readonly CheckedClassEdge[]).forEach(({ from, to, kind }, i) => {
    if (kind === undefined || !PARENT_KINDS.has(kind) || from === undefined || to === undefined) return;
    if (!nodes.has(from) || !nodes.has(to)) return;
    const back = upTo(parents, to, from);
    if (back === undefined) return parents.set(from, [...(parents.get(from) ?? []), to]);
    const names = [from, ...back].map((id) => JSON.stringify(id));
    const hint = "a class can't be its own parent, even through others: remove one of the lines in the loop";
    found.push({ path: `edges[${i}].to`, message: `the classes' parents go round in a loop: ${names.join(" → ")}`, hint });
  });
  return found;
};

/** The shortest way from `start` up through `parents` to `goal`, both included, or undefined when there's none. */
function upTo(parents: ReadonlyMap<string, readonly string[]>, start: string, goal: string): string[] | undefined {
  const cameFrom = new Map<string, string | undefined>([[start, undefined]]);
  const queue = [start];
  for (let at = queue.shift(); at !== undefined; at = queue.shift()) {
    if (at === goal) {
      const way: string[] = [];
      for (let step: string | undefined = at; step !== undefined; step = cameFrom.get(step)) way.unshift(step);
      return way;
    }
    for (const parent of parents.get(at) ?? []) {
      if (cameFrom.has(parent)) continue;
      cameFrom.set(parent, at);
      queue.push(parent);
    }
  }
  return undefined;
}

/**
 * What an architecture diagram's card is: a component of one of these kinds,
 * drawn as a card with its icon and kind word, or a class, drawn as a class card.
 */
export const ARCHITECTURE_KINDS = ["service", "api", "ui", "job", "queue", "database", "cache", "external", "library", "actor", "class"] as const;
export type ArchitectureKind = (typeof ARCHITECTURE_KINDS)[number];

/** The kinds drawn as component cards: every kind but a class. */
export type ComponentKind = Exclude<ArchitectureKind, "class">;

const ARCHITECTURE_NODE = object({
  noun: "node",
  description:
    `One part of a system. Every kind but "class" is a component card with its kind's icon and word. ` +
    `A node of kind "class" is a class card instead, with a class's fields: an enum (stereotype "enum") lists values instead of properties and methods. ${CLASS_RULES}`,
  rules: [rowStatusRule(CLASS_SECTIONS), rowLimitRule],
  fields: [
    required("id", { kind: "id", of: "node" }, "a unique id made of letters, digits and - _ . :"),
    required(
      "label",
      { kind: "text", text: LABEL, faces: [COMPONENT_LABEL_FACE, CLASS_NAME_FACE, ABSTRACT_CLASS_NAME_FACE] },
      "the name shown on the card",
    ),
    optional(
      "description",
      { kind: "text", text: DESCRIPTION, faces: [CARD_DESCRIPTION_FACE, CLASS_DESCRIPTION_FACE] },
      "a sentence or two drawn smaller and muted under the label, and shown in the tooltip",
    ),
    areaField("the id of the area the card is in"),
    placeField(),
    optional("status", STATUS, "what the change does to this card; leave it out for no status"),
    required(
      "kind",
      { kind: "choice", values: ARCHITECTURE_KINDS, later: false },
      'what the card is, shown by its icon and kind word; "class" draws a class card',
    ),
    ...classCardFields(true),
  ],
});

/** How one part of a system talks to another: a call it waits on, or a message or event it doesn't. */
export const ARCHITECTURE_EDGE_KINDS = ["call", "async"] as const;

const ARCHITECTURE_EDGE = edge({ kind: "ref", to: "node" }, "", [
  optional(
    "kind",
    { kind: "choice", values: ARCHITECTURE_EDGE_KINDS, later: false },
    "how the from card talks to the to card: call, drawn solid with a filled arrowhead, or async (a message or event), drawn dashed with an open arrowhead",
    "call",
  ),
]);

/** The most columns one table may have. */
const COLUMNS_PER_TABLE = 100;
const COLUMNS_HINT = 'split the table, or leave dull columns out and count them with "more"';

/** One column of a table: a row of its card. */
const COLUMN = object({
  noun: "column",
  fields: [
    required(
      "name",
      { kind: "text", text: COLUMN_NAME, faces: [COLUMN_NAME_FACE] },
      "the column's name, unique within its table",
    ),
    required("type", { kind: "text", text: COLUMN_TYPE, faces: [COLUMN_TYPE_FACE] }, "the column's type, such as uuid or varchar(200)"),
    optional("pk", BOOLEAN, "true marks the column as part of the primary key, drawn as PK", false),
    optional("fk", BOOLEAN, "true marks the column as a foreign key, drawn as FK", false),
    optional("unique", BOOLEAN, "true marks the column's values as unique, drawn as UQ", false),
    optional("nullable", BOOLEAN, "true lets the column be null, drawn as ? after its type", false),
    optional("status", STATUS, "what the change does to this column; leave it out for no status"),
  ],
});

/** A column is known by its name, so no two columns of a table share one, compared as tidied. */
const uniqueColumnNames: Rule = (checked, _given, path) => {
  const columns = (checked.columns ?? []) as readonly { readonly name?: string }[];
  const first = new Map<string, number>();
  return columns.flatMap((column, i) => {
    // A name that had a problem, or was blank, was reported already.
    if (!column.name) return [];
    const used = first.get(column.name);
    if (used === undefined) {
      first.set(column.name, i);
      return [];
    }
    return [
      {
        path: `${path}.columns[${i}].name`,
        message: `the column name ${JSON.stringify(column.name)} is already used by ${path}.columns[${used}]`,
        hint: "give every column in a table its own name",
      },
    ];
  });
};

const TABLE_NODE = object({
  noun: "node",
  description:
    `One table. Its columns' names are unique within it. Its columns' statuses must agree with its own: a column in a new or removed table can only have the table's status, and takes it when it has none; ` +
    `a column in an unchanged table can only be unchanged; and a table needs a status when any of its columns has one. ` +
    `A table has at most ${COLUMNS_PER_TABLE} columns.`,
  rules: [uniqueColumnNames, rowStatusRule(["columns"])],
  fields: [
    required("id", { kind: "id", of: "node" }, "a unique id made of letters, digits and - _ . :"),
    required("label", { kind: "text", text: LABEL, faces: [TABLE_NAME_FACE] }, "the table's name"),
    optional(
      "description",
      { kind: "text", text: DESCRIPTION, faces: [TABLE_DESCRIPTION_FACE] },
      "a short sentence drawn under the name",
    ),
    areaField("the id of the area the table is in"),
    placeField(),
    optional("status", STATUS, "what the change does to this card; leave it out for no status"),
    optional(
      "columns",
      { kind: "list", noun: "columns", items: COLUMN, maxItems: COLUMNS_PER_TABLE, limitHint: COLUMNS_HINT },
      "the table's columns, in order",
      [],
    ),
    optional("more", MORE, 'how many columns were left out on purpose, drawn as a muted "… N more" row'),
  ],
});

/** How many rows at one end of a relationship go with one row at the other, drawn as that end's crow's foot. */
export const CARDINALITIES = ["one", "zero-or-one", "many", "one-or-many", "zero-or-many"] as const;
const CARDINALITY: ChoiceDef<(typeof CARDINALITIES)[number]> = { kind: "choice", values: CARDINALITIES, later: false };

/** A line's end that names a column: the name of a column of the table at that end, drawn as that column's name is. */
const COLUMN_END: TextDef = { kind: "text", text: COLUMN_NAME, faces: [COLUMN_NAME_FACE] };

/** Each end of an ER line that can name a column: the field naming its table, and the field naming the column. */
const COLUMN_ENDS = [
  ["from", "fromColumn"],
  ["to", "toColumn"],
] as const;

/** A table as checked: a field that had a problem is missing. */
interface CheckedTable {
  readonly id?: string;
  readonly columns?: readonly { readonly name?: string }[];
}

type CheckedErEdge = { readonly [field in (typeof COLUMN_ENDS)[number][number]]?: string };

/**
 * A line's fromColumn and toColumn name columns of its own from and to
 * tables, compared as tidied. A from or to that names no node was reported
 * already, and so was a column name with a problem of its own, such as a
 * blank one; a table whose columns aren't all known, because their list or a
 * name had a problem, isn't judged. The hint lists the table's columns.
 */
const columnEndsRule: Rule = (checked, given) => {
  const tables = (checked.nodes ?? []) as readonly CheckedTable[];
  const listed = Array.isArray(given.nodes) ? (given.nodes as readonly unknown[]) : [];
  // The column names of the first table with each id, or undefined when they aren't all known.
  const names = new Map<string, ReadonlySet<string> | undefined>();
  tables.forEach((table, i) => {
    if (typeof table.id !== "string" || names.has(table.id)) return;
    const columns = (listed[i] as { readonly columns?: unknown } | undefined)?.columns;
    const known = (columns === undefined || Array.isArray(columns)) && (table.columns ?? []).every((c) => typeof c.name === "string");
    names.set(table.id, known ? new Set((table.columns ?? []).map((c) => c.name!)) : undefined);
  });
  return ((checked.edges ?? []) as readonly CheckedErEdge[]).flatMap((edge, i) =>
    COLUMN_ENDS.flatMap(([end, field]) => {
      const [table, name] = [edge[end], edge[field]];
      if (table === undefined || !name) return [];
      const columns = names.get(table);
      if (columns === undefined || columns.has(name)) return [];
      const quoted = JSON.stringify(table);
      const header = `leave ${field} out to attach the line at the table's header`;
      const choices = [...columns].map((column) => JSON.stringify(column)).join(", ");
      return [
        {
          path: `edges[${i}].${field}`,
          message: `no column named ${JSON.stringify(name)} in ${quoted}`,
          hint: columns.size === 0 ? `${quoted} has no columns: ${header}` : `use one of the columns of ${quoted} (${choices}), or ${header}`,
        },
      ];
    }),
  );
};

/**
 * A relationship between two tables. It has no kind: every ER line is a
 * relationship. Each end attaches at the column it names, or at its table's
 * header when it names none.
 */
const ER_EDGE = edge({ kind: "ref", to: "node" }, "", [
  optional(
    "fromColumn",
    COLUMN_END,
    "the name of the column of the from table the line starts at, such as a foreign key; leave it out to attach the line at the table's header",
  ),
  optional(
    "toColumn",
    COLUMN_END,
    "the name of the column of the to table the line ends at, such as the key it refers to; leave it out to attach the line at the table's header",
  ),
  required(
    "fromCardinality",
    CARDINALITY,
    "how many rows of the from table go with one row of the to table, drawn as a crow's foot at the from end",
  ),
  required(
    "toCardinality",
    CARDINALITY,
    "how many rows of the to table go with one row of the from table, drawn as a crow's foot at the to end",
  ),
  optional("enforced", BOOLEAN, "false shows a relationship the database doesn't enforce with a foreign key, drawn dotted", true),
]);

/** Each implemented type's definition. The registry of diagram types lists them, in the spec's order. */
/** Lines from their `from` card to their `to` card along the flow: every line of a flowchart, an architecture diagram and an ER diagram. */
const FROM_FIRST = (): OrderedEnds => ["from", "to"];

/** Of a class diagram's lines, only inherits and implements keep an order along the flow: the parent, their `to`, first. */
const PARENT_FIRST = (edge: Fields): OrderedEnds | undefined => (typeof edge.kind === "string" && PARENT_KINDS.has(edge.kind) ? ["to", "from"] : undefined);

export const CLASS_DIAGRAM = diagram("class", CLASS_NODE, CLASS_EDGE, "down", [areaRule, parentLoopRule, placeRule(PARENT_FIRST), nextToRule(PARENT_FIRST)]);
export const ER_DIAGRAM = diagram("er", TABLE_NODE, ER_EDGE, "right", [areaRule, columnEndsRule, placeRule(FROM_FIRST), nextToRule(FROM_FIRST)]);
export const FLOW_DIAGRAM = diagram("flow", FLOW_NODE, FLOW_EDGE, "down", [areaRule, noteAreaRule, notePlaceRule, placeRule(FROM_FIRST), nextToRule(FROM_FIRST)]);
export const ARCHITECTURE_DIAGRAM = diagram("architecture", ARCHITECTURE_NODE, ARCHITECTURE_EDGE, "down", [areaRule, placeRule(FROM_FIRST), nextToRule(FROM_FIRST)]);

/**
 * What a diagram whose `type` names none of `types` is checked against: only
 * the fields every type shares, as its other fields, and everything inside
 * its nodes and edges, aren't known.
 */
export function unknownTypeDefinition(types: readonly string[]): ObjectDef {
  return { ...sharedDefinition(types), otherFields: "allowed" };
}

/*
 * Theme files: a theme of the user's own, given to the CLI's --theme or to
 * render()'s theme option. It starts from a built-in theme and changes only
 * the colours it gives, grouped by what they colour.
 */

const COLOR: ColorDef = { kind: "color" };
const FRACTION: FractionDef = { kind: "fraction" };

/** A group of a theme's colours: every one optional, as what's left out keeps its built-in colour. */
function themeGroup<const F extends readonly Field[]>(noun: string, ...fields: F): ObjectDef<F[number]> {
  return object({ noun, fields });
}

/** How one status is drawn. Only removed parts fade, so only `removed` says how much. */
function statusColors(status: Status) {
  return themeGroup(
    `${status} status`,
    optional("color", COLOR, `${status} cards' outlines, ${status} lines and their labels' pills`),
    optional("badgeFill", COLOR, `the fill of the ${status.toUpperCase()} badge, and the tint of ${status} rows`),
    optional("badgeFillOpacity", FRACTION, "how strongly the badge's fill is drawn over the card: 1 is solid"),
    optional("badgeText", COLOR, `the word in the ${status.toUpperCase()} badge`),
  );
}

const REMOVED_COLORS = object({
  noun: "removed status",
  fields: [
    ...statusColors("removed").fields,
    optional("fadeOpacity", FRACTION, "how strongly removed cards, rows and lines are drawn: 1 is not faded at all"),
  ],
});

/** A theme file. Its groups and their colours are all optional: each one left out keeps the colour of the theme it extends. */
export const THEME_FILE = object({
  noun: "theme",
  fields: [
    optional("extends", { kind: "choice", values: THEME_NAMES, later: false }, "the built-in theme to start from", "light"),
    optional(
      "background",
      themeGroup(
        "background",
        optional("color", COLOR, "behind everything"),
        optional("dots", COLOR, "the grid of dots on the background"),
        optional("dotsOpacity", FRACTION, "how strongly the dots are drawn"),
      ),
      "the background and its grid of dots",
    ),
    optional(
      "card",
      themeGroup(
        "card",
        optional("fill", COLOR, "inside every card"),
        optional("border", COLOR, "the outline of a card with no status, or an unchanged one"),
        optional("divider", COLOR, "the thin lines between a card's sections"),
        optional("shadow", COLOR, "the shadow under each card"),
        optional("shadowOpacity", FRACTION, "how strongly the shadow is drawn"),
        optional("icon", COLOR, "an architecture card's icon"),
      ),
      "the cards",
    ),
    optional(
      "note",
      themeGroup("note", optional("fill", COLOR, "inside a flowchart's notes"), optional("connector", COLOR, "a note's dotted line to the shape it's about")),
      "flowchart notes",
    ),
    optional(
      "text",
      themeGroup("text", optional("normal", COLOR, "names, rows and labels"), optional("muted", COLOR, "descriptions, types and other quieter text")),
      "the text",
    ),
    optional(
      "line",
      themeGroup(
        "line",
        optional("color", COLOR, "lines with no status, or unchanged ones"),
        optional("hollowEndFill", COLOR, "inside the hollow triangles and diamonds at the ends of class lines"),
      ),
      "the lines between cards",
    ),
    optional("row", themeGroup("row", optional("tintOpacity", FRACTION, "how strongly a row with a status is tinted with its badge's fill")), "rows with a status"),
    optional(
      "areaBox",
      themeGroup(
        "area box",
        optional("fill", COLOR, "inside an area's box"),
        optional("fillOpacity", FRACTION, "how strongly the fill is drawn: boxes inside boxes add up"),
        optional("border", COLOR, "the outline of an area's box"),
        optional("name", COLOR, "the area's name at the top-left of its box"),
      ),
      'the boxes round areas, with "groupAreas": true',
    ),
    optional(
      "areaTag",
      themeGroup(
        "area tag",
        optional("fill", COLOR, "inside the tag"),
        optional("border", COLOR, "the tag's outline"),
        optional("text", COLOR, "the area's name in the tag"),
      ),
      "the tags naming a card's area, and the legend's area chips",
    ),
    optional(
      "status",
      object({
        noun: "status colours",
        fields: [
          optional("new", statusColors("new"), "how new parts are drawn"),
          optional("changed", statusColors("changed"), "how changed parts are drawn"),
          optional("removed", REMOVED_COLORS, "how removed parts are drawn"),
          optional("unchanged", statusColors("unchanged"), "how unchanged parts are drawn"),
        ],
      }),
      "the colours of each status, which the legend explains",
    ),
  ],
});
