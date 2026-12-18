import {
  ABSTRACT_CLASS_NAME_FACE,
  ABSTRACT_ROW_TEXT_FACE,
  CLASS_DESCRIPTION_FACE,
  CLASS_NAME_FACE,
  ENUM_SECTIONS,
  MEMBER_SECTIONS,
  ROW_TEXT_FACE,
  STEREOTYPE_FACE,
  type ClassNode,
  type ClassRow,
  type ClassSection,
  type Visibility,
} from "../input";
import { baseline, measure, type FaceId } from "../text";
import type { Sizes } from "../theme";
import { cardHead, described, measureBadge, rowBadge, rowBand, rowSections, underline, type CardBody, type PlaceRow, type Row, type TextLine } from "./frame";

const SYMBOLS = new Map<Visibility, string>([
  ["public", "+"],
  ["private", "-"],
  ["protected", "#"],
  ["package", "~"],
]);

const ROW_KINDS = new Map<ClassSection, Row["kind"]>([
  ["properties", "property"],
  ["methods", "method"],
  ["values", "value"],
]);

/**
 * A class card: any stereotype as a muted «…» line, then the name and any
 * description, centred at the top; then a section for the properties and one
 * for the methods, each under a divider, or an enum's one section of values.
 * Each section keeps its place, as in UML: a class with methods but no
 * properties has an empty properties section, so its methods are still under
 * the second divider. A class without methods has no methods section, and one
 * with no rows has neither. The "… N more" line ends the last section, or has
 * one of its own.
 *
 * It's the standard width, or `minWidth` when a tag and a badge need more.
 * Its name, stereotype and rows never wrap: a line too long for that width
 * makes the card wider. Only its description wraps, to the card's width.
 * Without `rowBadges`, a row's colours alone show its status.
 */
export function classBody(node: ClassNode, sizes: Sizes, minWidth: number, rowBadges = true): CardBody {
  const c = sizes.standardCard;
  const least = Math.max(c.width, minWidth);
  const nameFace = node.abstract || node.stereotype === "abstract" ? ABSTRACT_CLASS_NAME_FACE : CLASS_NAME_FACE;

  // An enum has only its values; any other class only its members.
  const drawn: readonly ClassSection[] = node.stereotype === "enum" ? ENUM_SECTIONS : MEMBER_SECTIONS;
  // Once any row has a visibility, every row's text starts after the symbol's column, so they line up.
  const symbols = drawn.some((section) => node[section].some((row) => row.visibility !== undefined));
  const textX = c.paddingX + (symbols ? measure("+ ", ROW_TEXT_FACE, sizes.row.fontSize) : 0);

  // Every section up to the last one with rows, empty ones included, each row's lines set against the least width.
  const sections = drawn
    .filter((_, i) => drawn.slice(i).some((section) => node[section].length > 0))
    .map((section) => node[section].map((member) => ({ member, kind: ROW_KINDS.get(section)!, ...rowLayout(member, section === "methods", least, textX, rowBadges, sizes) })));
  const width = Math.ceil(
    Math.max(
      least,
      measure(node.label, nameFace, c.nameSize) + 2 * c.paddingX,
      node.stereotype === undefined ? 0 : measure(`«${node.stereotype}»`, STEREOTYPE_FACE, c.stereotypeSize) + 2 * c.paddingX,
      ...sections.flat().map((row) => row.width),
    ),
  );
  const head = cardHead(node.label, nameFace, node.description, CLASS_DESCRIPTION_FACE, width, sizes, node.stereotype);
  const placed = sections.map((section) => section.map((row): PlaceRow => (top) => classRow(row, top, width, textX, sizes)));
  const more = node.more === undefined ? undefined : { count: node.more, x: textX, face: ROW_TEXT_FACE };
  const { bottom, ...rows } = rowSections(placed, more, head.bottom, sizes);

  const named = node.stereotype === undefined ? node.label : `«${node.stereotype}» ${node.label}`;
  const outline = { kind: "rounded", radius: sizes.card.radius } as const;
  return { kind: "class", width, height: bottom, outline, tooltip: described(named, node.description), texts: head.texts, ...rows };
}

/** One row set out before it's placed: its lines, whether it shows a badge, and how wide a card it needs. */
interface RowLayout {
  readonly member: ClassRow;
  readonly kind: Row["kind"];
  readonly lines: readonly RowLine[];
  readonly badge: boolean;
  readonly width: number;
}

/**
 * A row's lines, and how wide a card must be to hold them, each whole, with
 * its badge after them. A method, written with params or as a whole signature
 * in its text, is drawn as code is: on one line when it fits a card `least`
 * wide, otherwise one param per line.
 */
function rowLayout(member: ClassRow, method: boolean, least: number, textX: number, rowBadges: boolean, sizes: Sizes): Omit<RowLayout, "member" | "kind"> {
  const r = sizes.row;
  const right = sizes.standardCard.paddingX;
  const badge = rowBadges && member.status !== undefined;
  const badgeRoom = badge ? measureBadge(member.status!, sizes) + r.badgeGap : 0;
  const face = member.abstract ? ABSTRACT_ROW_TEXT_FACE : ROW_TEXT_FACE;
  const lines = rowLines(member, method, face, r.fontSize, least - right - textX - badgeRoom);
  const longest = Math.max(...lines.map((line) => line.indent + measure(line.text, face, r.fontSize)));
  return { lines, badge, width: textX + longest + badgeRoom + right };
}

/**
 * One row, a member or an enum value, from `top` down: its lines after its
 * visibility symbol and, when it shows a status badge, clear of it at the
 * row's right-hand end. An abstract row's text is italic and a static row's
 * is underlined; its symbol, a mark in its own column, stays upright and plain.
 */
function classRow({ member, kind, lines, badge }: RowLayout, top: number, width: number, textX: number, sizes: Sizes): { row: Row; height: number } {
  const r = sizes.row;
  const left = sizes.standardCard.paddingX;
  const { status } = member;
  const symbol = member.visibility === undefined ? undefined : SYMBOLS.get(member.visibility)!;
  const face = member.abstract ? ABSTRACT_ROW_TEXT_FACE : ROW_TEXT_FACE;
  const offset = baseline(face, r.fontSize, r.lineHeight);
  const height = 2 * r.paddingY + lines.length * r.lineHeight;
  const text = rowSignature(member);
  const row: Row = {
    id: member.id,
    kind,
    ...(status === undefined ? {} : { status }),
    ...(badge ? { badge: rowBadge(status!, width - left, top, sizes) } : {}),
    tooltip: symbol === undefined ? text : `${symbol} ${text}`,
    box: rowBand(top, height, width, sizes),
    // The symbol sits in its own column, level with the first line, so a removed row's strike starts after it.
    ...(symbol === undefined
      ? {}
      : { symbol: rowText(symbol, left, top + r.paddingY + baseline(ROW_TEXT_FACE, r.fontSize, r.lineHeight), sizes) }),
    texts: lines.map((line, i) => {
      const t = rowText(line.text, textX + line.indent, top + r.paddingY + i * r.lineHeight + offset, sizes, face);
      return member.static ? { ...t, underline: underline(t, sizes) } : t;
    }),
  };
  return { row, height };
}

/** A row's whole text on one line: its own text, or, for a method written with params or a return type, its signature. */
function rowSignature(member: ClassRow): string {
  if (member.params === undefined && member.returns === undefined) return member.text;
  return `${member.text}(${(member.params ?? []).join(", ")})${returnPart(member)}`;
}

/** What a method returns, as it follows its closing bracket. */
function returnPart(member: ClassRow): string {
  return member.returns === undefined ? "" : `: ${member.returns}`;
}

/** One drawn line of a row's text, `indent` px in from where its text starts. */
interface RowLine {
  readonly text: string;
  readonly indent: number;
}

/**
 * A row's lines, none of them wrapped. Its whole text is one line; but a
 * method whose signature is longer than `room` px, and has params, opens its
 * bracket after its name, takes one line for each param, indented two spaces
 * as code is, and closes it, with what it returns, on a line of its own.
 */
function rowLines(member: ClassRow, method: boolean, face: FaceId, size: number, room: number): RowLine[] {
  const text = rowSignature(member);
  const parts = method ? signatureParts(member) : undefined;
  if (parts === undefined || parts.params.length === 0 || measure(text, face, size) <= room + FIT_TOLERANCE) return [{ text, indent: 0 }];
  const { name, params, after } = parts;
  const indent = measure("  ", face, size);
  return [
    { text: `${name}(`, indent: 0 },
    ...params.map((param, i) => ({ text: i < params.length - 1 ? `${param},` : param, indent })),
    { text: `)${after}`, indent: 0 },
  ];
}

/** A method's signature in parts: its name, its params, and what follows the closing bracket, such as what it returns. */
interface SignatureParts {
  readonly name: string;
  readonly params: readonly string[];
  readonly after: string;
}

/**
 * A method's signature in parts: from its params and returns, or read from a
 * signature written whole in its text, such as "find(id: int, by: Map<K, V>): T".
 * A comma splits params only outside brackets. Text that isn't a name and
 * one bracketed list, its brackets matched, has no parts, and stays one line.
 */
function signatureParts(member: ClassRow): SignatureParts | undefined {
  if (member.params !== undefined || member.returns !== undefined) {
    return { name: member.text, params: member.params ?? [], after: returnPart(member) };
  }
  const { text } = member;
  const open = text.indexOf("(");
  if (open < 1) return undefined;
  const params: string[] = [];
  const stack: string[] = [];
  let start = open + 1;
  for (let i = start; i < text.length; i++) {
    const ch = text[i]!;
    const prev = text[i - 1];
    if (ch === "(" || ch === "[" || ch === "{" || ch === "<") stack.push(CLOSERS[ch]!);
    else if (ch === ">" && (prev === "=" || prev === "-")) continue; // an arrow, as in "(x) => y", not a closing bracket
    else if (ch === ")" && stack.length === 0) {
      params.push(text.slice(start, i).trim());
      const found = params.filter((param) => param !== "");
      // An empty param between commas means the text isn't a list we can set out.
      if (found.length !== params.length && !(params.length === 1 && found.length === 0)) return undefined;
      return { name: text.slice(0, open).trimEnd(), params: found, after: text.slice(i + 1) };
    } else if (ch === ")" || ch === "]" || ch === "}" || ch === ">") {
      if (stack.pop() !== ch) return undefined;
    } else if (ch === "," && stack.length === 0) {
      params.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  return undefined;
}

/** The bracket that closes each opening one. */
const CLOSERS: Readonly<Record<string, string>> = { "(": ")", "[": "]", "{": "}", "<": ">" };

/** How far past its room a line may measure and still fit, for rounding in the widths. */
const FIT_TOLERANCE = 1e-6;

/** A line of row text with its baseline at `y`. */
function rowText(text: string, x: number, y: number, sizes: Sizes, face: FaceId = ROW_TEXT_FACE): TextLine {
  return { text, x, y, face, size: sizes.row.fontSize, anchor: "start", color: "text" };
}
