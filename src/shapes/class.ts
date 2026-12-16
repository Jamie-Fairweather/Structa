import {
  ABSTRACT_CLASS_NAME_FACE,
  ABSTRACT_ROW_TEXT_FACE,
  CLASS_DESCRIPTION_FACE,
  CLASS_NAME_FACE,
  ENUM_SECTIONS,
  MEMBER_SECTIONS,
  ROW_TEXT_FACE,
  type ClassNode,
  type ClassRow,
  type ClassSection,
  type Visibility,
} from "../input";
import { baseline, measure, wrap, type FaceId } from "../text";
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
 * A class card, one standard width: any stereotype as a muted «…» line, then
 * the name and any description, centred at the top; then a section for the
 * properties and one for the methods, each under a divider, or an enum's one
 * section of values. Each section keeps its place, as in UML: a class with
 * methods but no properties has an empty properties section, so its methods
 * are still under the second divider. A class without methods has no methods
 * section, and one with no rows has neither. The "… N more" line ends the
 * last section, or has one of its own. Only a tag and a badge too wide for
 * the standard width make it wider, `minWidth`.
 */
export function classBody(node: ClassNode, sizes: Sizes, minWidth: number): CardBody {
  const c = sizes.standardCard;
  const width = Math.max(c.width, minWidth);
  const nameFace = node.abstract || node.stereotype === "abstract" ? ABSTRACT_CLASS_NAME_FACE : CLASS_NAME_FACE;
  const head = cardHead(node.label, nameFace, node.description, CLASS_DESCRIPTION_FACE, width, sizes, node.stereotype);

  // An enum has only its values; any other class only its members.
  const drawn: readonly ClassSection[] = node.stereotype === "enum" ? ENUM_SECTIONS : MEMBER_SECTIONS;
  // Once any row has a visibility, every row's text starts after the symbol's column, so they line up.
  const symbols = drawn.some((section) => node[section].some((row) => row.visibility !== undefined));
  const textX = c.paddingX + (symbols ? measure("+ ", ROW_TEXT_FACE, sizes.row.fontSize) : 0);

  // Every section up to the last one with rows, empty ones included.
  const sections = drawn
    .filter((_, i) => drawn.slice(i).some((section) => node[section].length > 0))
    .map((section) => node[section].map((member): PlaceRow => (top) => classRow(member, ROW_KINDS.get(section)!, top, width, textX, sizes)));
  const more = node.more === undefined ? undefined : { count: node.more, x: textX, face: ROW_TEXT_FACE };
  const { bottom, ...rows } = rowSections(sections, more, head.bottom, sizes);

  const named = node.stereotype === undefined ? node.label : `«${node.stereotype}» ${node.label}`;
  const outline = { kind: "rounded", radius: sizes.card.radius } as const;
  return { kind: "class", width, height: bottom, outline, tooltip: described(named, node.description), texts: head.texts, ...rows };
}

/**
 * One row, a member or an enum value, from `top` down: its text wrapped after
 * its visibility symbol and, when it has a status, clear of the badge at its
 * right-hand end. A method written with params is drawn as code is: on one
 * line when it fits, otherwise one param per line, indented. An abstract
 * row's text is italic and a static row's is underlined; its symbol, a mark
 * in its own column, stays upright and plain.
 */
function classRow(
  member: ClassRow,
  kind: Row["kind"],
  top: number,
  width: number,
  textX: number,
  sizes: Sizes,
): { row: Row; height: number } {
  const r = sizes.row;
  const left = sizes.standardCard.paddingX;
  const { status } = member;
  const symbol = member.visibility === undefined ? undefined : SYMBOLS.get(member.visibility)!;
  const badgeWidth = status === undefined ? 0 : measureBadge(status, sizes);
  const room = width - left - textX - (status === undefined ? 0 : badgeWidth + r.badgeGap);
  const face = member.abstract ? ABSTRACT_ROW_TEXT_FACE : ROW_TEXT_FACE;
  const text = rowSignature(member);
  const lines = rowLines(member, text, face, r.fontSize, room);
  const offset = baseline(face, r.fontSize, r.lineHeight);
  const height = 2 * r.paddingY + lines.length * r.lineHeight;
  const row: Row = {
    id: member.id,
    kind,
    ...(status === undefined ? {} : { status, badge: rowBadge(status, width - left, top, sizes) }),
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
 * A row's lines in `room` px. Its whole text wraps where it can; but a
 * method with params that won't fit on one line opens its bracket after its
 * name, takes one line for each param, indented two spaces as code is, and
 * closes it, with what it returns, on a line of its own. A line still too
 * long wraps in its place.
 */
function rowLines(member: ClassRow, text: string, face: FaceId, size: number, room: number): RowLine[] {
  const at = (indent: number) => (line: string) => ({ text: line, indent });
  const whole = wrap(text, face, size, room);
  const params = member.params ?? [];
  if (whole.length === 1 || params.length === 0) return whole.map(at(0));
  const indent = measure("  ", face, size);
  return [
    ...wrap(`${member.text}(`, face, size, room).map(at(0)),
    ...params.flatMap((param, i) => wrap(i < params.length - 1 ? `${param},` : param, face, size, room - indent).map(at(indent))),
    ...wrap(`)${returnPart(member)}`, face, size, room).map(at(0)),
  ];
}

/** A line of row text with its baseline at `y`. */
function rowText(text: string, x: number, y: number, sizes: Sizes, face: FaceId = ROW_TEXT_FACE): TextLine {
  return { text, x, y, face, size: sizes.row.fontSize, anchor: "start", color: "text" };
}
