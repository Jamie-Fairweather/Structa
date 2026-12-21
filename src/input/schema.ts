import { drawableRanges, type FaceId } from "../text";
import {
  ID_PATTERN,
  sharedDefinition,
  TEXT_KINDS,
  type Condition,
  type Def,
  type Field,
  type ListDef,
  type ObjectDef,
} from "./definitions";

/** A JSON value; objects are built in a fixed key order. */
type JsonSchema = { [key: string]: unknown };

/**
 * The JSON Schema (draft 2020-12) for diagrams of these types, in this
 * order, generated from the same definitions as the validator. The top level
 * holds the fields every type shares; each type's nodes and edges come in a
 * branch chosen by `type`. The validator also checks what a schema can't
 * say: references and unique ids.
 */
export function schemaOf(types: readonly { readonly type: string; readonly definition: ObjectDef }[]): JsonSchema {
  const shared = sharedDefinition(types.map(({ type }) => type));
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "Structa diagram",
    description:
      'One diagram for Structa to draw. Text is plain text in Latin letters, digits and common symbols, with no control characters; runs of spaces collapse to one, and text can\'t be only spaces. Ids must be unique across nodes and edges, a row\'s id within its card, and an area\'s among the areas; "from", "to" and "about" must name a node that isn\'t a note (lines connect cards only, never areas), an ER line\'s "fromColumn" and "toColumn" must name a column of its from and to tables, and a node\'s "area" and an area\'s "parent" must name an area.',
    ...objectSchema(shared),
    allOf: types.map(({ type, definition }) => ({
      if: { properties: { type: { const: type } }, required: ["type"] },
      then: { properties: { ...ownDefaults(definition, shared), nodes: itemsSchema(definition, "nodes"), edges: itemsSchema(definition, "edges") } },
    })),
    $defs: {
      id: { description: "letters, digits and - _ . :", type: "string", pattern: ID_PATTERN },
      ...Object.fromEntries(
        TEXT_KINDS.map((kind) => [
          kind.name,
          // The pattern says "not only spaces": the validator trims text and then rejects it if nothing is left.
          { description: `${kind.description}: plain text`, type: "string", minLength: 1, maxLength: kind.maxLength, pattern: "[^ ]" },
        ]),
      ),
    },
  };
}

/** The top-level defaults a type has of its own, such as ER's direction, that differ from the `shared` ones every type has. */
function ownDefaults(def: ObjectDef, shared: ObjectDef): JsonSchema {
  const defaults = new Map(shared.fields.map((field) => [field.name, field.default]));
  return Object.fromEntries(
    def.fields
      .filter((field) => typeof field.default !== "object" && field.default !== defaults.get(field.name))
      .map((field) => [field.name, { default: field.default }]),
  );
}

/** What one item of a type's `nodes` or `edges` list must be. */
function itemsSchema(def: ObjectDef, name: "nodes" | "edges"): JsonSchema {
  const list = def.fields.find((field) => field.name === name)!.def as ListDef;
  return { type: "array", items: defSchema(list.items) };
}

function objectSchema(def: ObjectDef): JsonSchema {
  const conditional = def.fields.filter((field) => field.onlyWhen !== undefined);
  return {
    ...(def.description === undefined ? {} : { description: def.description }),
    type: "object",
    properties: Object.fromEntries(def.fields.map((field) => [field.name, fieldSchema(field)])),
    required: def.fields.filter((f) => f.required).map((f) => f.name),
    // Each field that needs a condition, given, makes the object hold it.
    ...(conditional.length === 0
      ? {}
      : { dependentSchemas: Object.fromEntries(conditional.map((field) => [field.name, conditionSchema(field.onlyWhen!)])) }),
    // Its fields are all optional, and exactly one of them is given.
    ...(def.exactlyOne ? { minProperties: 1, maxProperties: 1 } : {}),
    additionalProperties: def.otherFields === "allowed",
  };
}

/** What an object must be for every one of `conditions` to hold: a field left out doesn't have the value. */
function conditionSchema(conditions: readonly Condition[]): JsonSchema {
  const each = conditions.map(({ field, value, not }) => {
    const holds = { properties: { [field]: { const: value } }, required: [field] };
    return not ? { not: holds } : holds;
  });
  return each.length === 1 ? each[0]! : { allOf: each };
}

function fieldSchema(field: Field): JsonSchema {
  const schema: JsonSchema = { description: field.description, ...defSchema(field.def) };
  if (field.default !== undefined) schema.default = typeof field.default === "object" ? [] : field.default;
  return schema;
}

function defSchema(def: Def): JsonSchema {
  switch (def.kind) {
    case "object":
      return objectSchema(def);
    case "list":
      // Items that depend on the diagram's type are given in that type's branch.
      return { type: "array", maxItems: def.maxItems, ...(def.items.kind === "any" ? {} : { items: defSchema(def.items) }) };
    case "text":
      // The length limit lives under $defs; the characters allowed depend on the faces this field is drawn in.
      return { $ref: `#/$defs/${def.text.name}`, type: "string", pattern: drawablePattern(def.faces) };
    case "id":
    case "ref":
      return { $ref: "#/$defs/id" };
    case "choice":
      return { enum: [...def.values] };
    case "either":
      return { oneOf: [defSchema(def.word), defSchema(def.object)] };
    case "boolean":
      return { type: "boolean" };
    case "count":
      return { type: "integer", minimum: def.min, maximum: def.max };
    case "const":
      return { const: def.value };
    case "color":
      return { type: "string", pattern: COLOR_PATTERN };
    case "fraction":
      return { type: "number", minimum: 0, maximum: 1 };
    case "any":
      return {};
  }
}

/** A colour as #rrggbb or #rgb, as the validator takes it. */
const COLOR_PATTERN = "^#([0-9a-fA-F]{3}){1,2}$";

/**
 * The JSON Schema (draft 2020-12) for a theme file, generated from the same
 * definition as the validator.
 */
export function themeSchemaOf(def: ObjectDef): JsonSchema {
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "Structa theme",
    description:
      'A theme of your own for Structa to draw in. It starts from the built-in theme in "extends" and changes only the colours it gives, each written as "#rrggbb". Everything is optional.',
    ...objectSchema(def),
  };
}

/** Only the characters every one of `faces` can draw, read from the width tables the validator uses. */
function drawablePattern(faces: readonly FaceId[]): string {
  const hex = (codePoint: number) => `\\u${codePoint.toString(16).toUpperCase().padStart(4, "0")}`;
  const ranges = drawableRanges(faces).map(([first, last]) => (first === last ? hex(first) : `${hex(first)}-${hex(last)}`));
  return `^[${ranges.join("")}]*$`;
}
