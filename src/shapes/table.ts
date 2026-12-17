import {
  COLUMN_NAME_FACE,
  COLUMN_TYPE_FACE,
  TABLE_DESCRIPTION_FACE,
  TABLE_NAME_FACE,
  type TableColumn,
  type TableNode,
} from "../input";
import { baseline, measure, type FaceId } from "../text";
import type { Sizes } from "../theme";
import { cardHead, described, measureBadge, rowBadge, rowBand, rowSections, type CardBody, type PlaceRow, type Row, type TextLine } from "./frame";

/**
 * A table card: the table's name centred at the top, then its columns under a
 * divider, one row each. A column's type sits in a column of its own, lined up
 * after the longest name. It's as wide as a class card, or `minWidth` when a
 * tag and a badge need more. Its name and columns never wrap: one too long
 * for that width makes the card wider. Only its description wraps, to the
 * card's width. Without `rowBadges`, a column's colours alone show its status.
 */
export function tableBody(node: TableNode, sizes: Sizes, minWidth: number, rowBadges = true): CardBody {
  const c = sizes.standardCard;
  const { nameX, typeX } = columnsAt(node.columns, sizes);
  const width = Math.ceil(
    Math.max(
      c.width,
      minWidth,
      measure(node.label, TABLE_NAME_FACE, c.nameSize) + 2 * c.paddingX,
      ...node.columns.map((column) => typeX + measure(typeText(column), COLUMN_TYPE_FACE, sizes.row.fontSize) + badgeRoom(column, rowBadges, sizes) + c.paddingX),
    ),
  );
  const head = cardHead(node.label, TABLE_NAME_FACE, node.description, TABLE_DESCRIPTION_FACE, width, sizes);
  const columns: Columns = { width, badges: rowBadges, nameX, typeX };
  // A table with no columns has no section of them.
  const sections = node.columns.length === 0 ? [] : [node.columns.map((column): PlaceRow => (top) => columnRow(column, top, columns, sizes))];
  const more = node.more === undefined ? undefined : { count: node.more, x: columns.nameX, face: COLUMN_NAME_FACE };
  const { bottom, ...rows } = rowSections(sections, more, head.bottom, sizes);
  const outline = { kind: "rounded", radius: sizes.card.radius } as const;
  // The header runs from the top of the card to its divider; without one, it's the whole card.
  const header = { top: 0, bottom: head.bottom };
  return { kind: "table", width, height: bottom, outline, tooltip: described(node.label, node.description), texts: head.texts, ...rows, header };
}

/** Key markers are fixed words, so they need no checking against the font. */
const MARKER_FACE: FaceId = "inter-bold";

/** A column's key markers, in a fixed order: "PK FK UQ", or "" for none. */
function markers(column: TableColumn): string {
  return [column.pk && "PK", column.fk && "FK", column.unique && "UQ"].filter(Boolean).join(" ");
}

/** How wide a table is, and where its names and types start, the same for every row. */
interface Columns {
  readonly width: number;
  /** Whether a column with a status shows it in a badge. */
  readonly badges: boolean;
  readonly nameX: number;
  readonly typeX: number;
}

/**
 * Where a table's names start, after the widest key markers once any column
 * has one, so they line up; and where its types start, `typeGap` after the
 * longest name.
 */
function columnsAt(columns: readonly TableColumn[], sizes: Sizes): { nameX: number; typeX: number } {
  const { paddingX } = sizes.standardCard;
  const t = sizes.tableCard;
  const widestMarkers = Math.max(0, ...columns.map((column) => measure(markers(column), MARKER_FACE, t.markerSize)));
  const nameX = paddingX + (widestMarkers > 0 ? Math.ceil(widestMarkers) + t.markerGap : 0);
  const longest = Math.max(0, ...columns.map((column) => measure(column.name, COLUMN_NAME_FACE, sizes.row.fontSize)));
  return { nameX, typeX: nameX + Math.ceil(longest) + t.typeGap };
}

/** The room a column's badge takes at the row's right-hand end, with the gap before it: none when it shows none. */
function badgeRoom({ status }: TableColumn, badges: boolean, sizes: Sizes): number {
  return status === undefined || !badges ? 0 : measureBadge(status, sizes) + sizes.row.badgeGap;
}

/** A column's type as drawn: with ? after it when the column is nullable. */
function typeText(column: TableColumn): string {
  return column.nullable ? `${column.type}?` : column.type;
}

/**
 * One column's row, from `top` down: its key markers, its name in its own
 * column, then its type, with ? after it when the column is nullable.
 */
function columnRow(column: TableColumn, top: number, at: Columns, sizes: Sizes): { row: Row; height: number } {
  const r = sizes.row;
  const { paddingX } = sizes.standardCard;
  const { status } = column;
  const type = typeText(column);
  const height = 2 * r.paddingY + r.lineHeight;
  // Every text in the row sits on the baseline of a line of row text, the markers too.
  const y = top + r.paddingY + baseline(COLUMN_NAME_FACE, r.fontSize, r.lineHeight);
  const line = (text: string, x: number, face: FaceId, color: TextLine["color"]): TextLine => ({
    text,
    x,
    y,
    face,
    size: r.fontSize,
    anchor: "start",
    color,
  });
  const keys = markers(column);
  const row: Row = {
    id: column.name,
    kind: "column",
    ...(status === undefined ? {} : { status }),
    ...(status === undefined || !at.badges ? {} : { badge: rowBadge(status, at.width - paddingX, top, sizes) }),
    tooltip: `${keys === "" ? "" : `${keys} `}${column.name}: ${type}`,
    box: rowBand(top, height, at.width, sizes),
    // The markers sit in their own column, like a class member's visibility, so a removed row's strike starts after them.
    ...(keys === ""
      ? {}
      : {
          symbol: {
            text: keys,
            x: paddingX,
            y,
            face: MARKER_FACE,
            size: sizes.tableCard.markerSize,
            anchor: "start",
            color: "mutedText",
          },
        }),
    texts: [
      line(column.name, at.nameX, COLUMN_NAME_FACE, "text"),
      line(type, at.typeX, COLUMN_TYPE_FACE, "mutedText"),
    ],
  };
  return { row, height };
}
