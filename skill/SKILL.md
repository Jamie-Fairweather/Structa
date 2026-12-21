---
name: structa
description: Draws class, ER, flowchart and architecture diagrams as SVG or PNG from a JSON file, with new, changed and removed parts colour-coded and cards grouped into areas. Use when a picture would explain a design or a change, such as which classes a change touches, how tables relate, how a request flows through a system, or the steps of a process.
---

# Structa

Structa turns one JSON file describing one diagram into an SVG or PNG image. It lays the diagram out itself: you say what is there and how it connects, and never where it goes.

## Running it

`structa.mjs` is the file in this skill's folder. It needs Node 20 or newer and nothing installed. Run it with `node`: Bun and Deno are untested. Run it from your own working folder, and wherever the commands below say `structa.mjs`, give its full path. It finds the files beside it itself, and the files you name are relative to where you are.

```sh
node structa.mjs example architecture > diagram.json   # a working example to start from
node structa.mjs diagram.json -o diagram.png           # draw it
```

In PowerShell, don't use >, < or a pipe with Structa: > saves text as UTF-16, which Structa refuses, < doesn't work there, and a pipe can mangle characters such as →. Copy the example file from the `examples/` folder beside `structa.mjs`, such as `examples/architecture.json`, or `examples/themes/harbour.json` for a theme, rather than printing it. Write every image with `-o`, and name the JSON file rather than `-`.

More ways to run it:

```sh
node structa.mjs diagram.json -o diagram.svg -o diagram.png   # both, from one layout
node structa.mjs diagram.json --theme dark -o diagram-dark.png
node structa.mjs theme dark > our-theme.json                  # a theme to make your own
node structa.mjs diagram.json --theme our-theme.json -o diagram-ours.png
node structa.mjs diagram.json --scale 4 -o diagram-large.png
node structa.mjs diagram.json --no-embed-fonts -o diagram-plain.svg
node structa.mjs diagram.json > diagram.svg                   # no -o: the SVG goes to stdout
node structa.mjs - -o diagram.svg < diagram.json              # read the JSON from stdin
node structa.mjs schema                                       # the JSON Schema
node structa.mjs --help
```

- `-o` picks the format from the file's extension, `.svg` or `.png` in any letter case. Repeat it for more files.
- `--theme` is `light` (the default), `dark`, or a theme file of your own ending in `.json`, and wins over the JSON's `theme`. See "Themes of your own" below.
- `--scale` sets a PNG's pixels per SVG pixel: a whole number from 1 to 4, 2 by default.
- `--no-embed-fonts` makes a smaller SVG that relies on the viewer having the fonts. PNGs always have them.
- Write the JSON file as UTF-8. A byte-order mark is fine, and UTF-16 is refused with a hint.

Exit code 0 means success. 1 means bad input or a failed render: each problem is one line on stderr, with where it is and a hint, and no file is written. Fix every problem listed, then run it again. 2 means a mistake in the command itself.

## Choosing the type

One file is one diagram, and its `type` is the question it answers.

- `class`: classes, interfaces and enums, with their properties and methods, and how they relate: `inherits`, `implements`, `composition`, `aggregation`, `association` or `dependency`. Use it for code structure, and for which members a change adds, changes or removes.
- `er`: database tables with their columns, and the relationships between them as crow's-foot lines. A line joins the columns it names in `fromColumn` and `toColumn`, with a `fromCardinality` and a `toCardinality` such as `one` or `zero-or-many`. Use it for a schema or a migration.
- `flow`: the steps of a process, with decisions and loops. Each node has a `shape`: `start`, `end`, `step`, `decision`, `io`, `subprocess`, or a `note` joined to the step it is `about`. Use it for a procedure, how a request is handled, or the steps a user takes.
- `architecture`: the parts of a system and how they talk. Each card has a `kind`, such as `ui`, `api`, `service`, `queue` or `database`, or `class` for a class card among them. A line is a `call` (solid) or `async` (dashed) for messages and events. Use it for how a request flows through a system, and for a change map: which parts and classes a change touches, from a portal through an API and services to a database.

For a change that spans a system, draw an `architecture` change map of the whole, then a `class` or `er` diagram for any part that needs more detail.

## Writing the JSON

Start from your type's example, printed by `example <type>`, and change it. More examples sit in `examples/` beside `structa.mjs`: `examples/architecture-change-map.json` is a full change map with areas. The schema, printed by `schema` and saved as `structa.schema.json`, describes every field and its limits.

Every type shares the same building blocks:

```json
{
  "type": "architecture",
  "title": "Town library: renewing a loan online",
  "areas": [
    { "id": "web", "label": "Website" },
    { "id": "office", "label": "Back office" }
  ],
  "nodes": [
    { "id": "site", "label": "Library website", "kind": "ui", "area": "web", "status": "changed" },
    { "id": "renewals", "label": "Loan renewals", "kind": "service", "area": "office", "status": "new", "description": "Adds two weeks to a loan" },
    { "id": "printout", "label": "Weekly overdue printout", "kind": "job", "area": "office", "status": "removed" },
    { "id": "db", "label": "Library database", "kind": "database", "area": "office", "status": "unchanged" }
  ],
  "edges": [
    { "from": "site", "to": "renewals", "label": "renew a loan", "status": "new", "emphasis": true },
    { "from": "renewals", "to": "db", "label": "save due date", "status": "new" },
    { "from": "printout", "to": "db", "label": "read loans", "status": "removed" }
  ]
}
```

- Each node has an `id`, unique across nodes and edges, and a `label`, the name shown. It may have a `description`, an `area`, a `status` and a `place`.
- Each edge joins the node ids in `from` and `to`, and may have a `label`, a `status` and `"emphasis": true`.
- The top level may have a `title` and `description`, drawn at the top-left.
- Unknown fields are errors, so a typo never changes the picture quietly.
- Text is plain and on one line: no Markdown, HTML, links, tabs or line breaks. Use Latin letters, digits and common symbols such as → … • ≤ ≥ ×. Other scripts and emoji are refused, with the character named. Long text wraps by itself, except in class and table cards (see below).

## Showing a change honestly

When the diagram shows how things are, leave `status` out everywhere. When it shows a change, give each card, row (a method, property, enum value or column) and line the status that is true of it:

- `new`: the change adds it.
- `changed`: it stays, but the change alters it. A card whose rows change is `changed`.
- `removed`: the change takes it away. Keep removed parts in the picture: Structa draws them faded and struck through, so the reader sees what goes.
- `unchanged`: the change leaves it alone, and it is there for context.

Include an unchanged part only when the change needs it to make sense, such as the caller of a changed service or the table a new foreign key points to. Leave the rest out, and count the rows you leave out of a card with `more`, which draws a muted "… 12 more" row.

Rows in a `new` or `removed` card take the card's status, so leave theirs out. A card whose rows have a status needs one of its own, usually `changed`, and an `unchanged` card holds no new, changed or removed rows. Structa refuses a diagram that breaks these rules, so the picture never contradicts itself.

Lines show their status by colour alone. Mark the main path through a busy diagram with `"emphasis": true`, which draws it thicker. The legend at the bottom lists the statuses and areas used, and `"legend": false` leaves it out.

Cards and rows show their status by colour and with a small badge naming it. `badges` chooses which to draw: `all` (the default), `cards` to keep the cards' badges but leave the rows' out, which gives row text more room, or `none` to show every status by colour alone.

## Areas

Use `areas` when cards belong to parts of a system or to teams: an admin portal, an API and a database, or who does each step of a process. Declare each area once in `areas`, with an `id` and a short `label`, and put cards in it with `area`. An area can sit inside another through `parent`, at most 4 levels deep. Every area needs a card in it, directly or in an area inside it. Lines join cards, never areas.

- By default each card shows its area's name as a small tag on its border. The layout then follows the connections alone, which keeps it tidiest. Use this for busy change maps, and when many lines cross between areas.
- `"groupAreas": true` draws a box round each area's cards instead, nested as the areas are. Use it when the grouping is the point, such as a portal, an API and a database that should read as blocks, or loose swimlanes in a flowchart.

## Reading order and direction

Structa places every card. You steer it two ways:

- List `nodes` in reading order: first where a reader starts, such as the caller, the first step or a parent class, then what follows. The order gently guides where the layout starts, and the connections still win. Every diagram is then packed tight, inside its area boxes when it has them, aiming for a picture from square to 16:9 wide, as small as it can be, so cards keep only the order their lines set, such as parents before their children or each step after the one before it. A line that closes a loop may run back. With `"groupAreas": true`, so may a line between an area box and another box, or a card outside it, that other lines also join the other way round, as a box can't come both before and after the other.
- `direction` is `down` or `right`. ER diagrams run `right` by default, the others `down`. Class diagrams put parents before their children either way. For a flowchart with a long chain of steps, set `"direction": "right"`: going down, every step must sit below the one before it, so a long chain comes out as a tall strip.

## Placing a card at an edge

Give a card `place` to keep it at one edge of the picture: `top`, `bottom`, `left` or `right`. Use it for a card a reader looks for in a set spot, such as the people using a system on the left or its database at the bottom, and leave the rest to the layout.

```json
{
  "type": "architecture",
  "title": "Bike hire: returning a bike",
  "nodes": [
    { "id": "app", "label": "Hire app", "kind": "ui", "place": "left" },
    { "id": "docks", "label": "Dock sensors", "kind": "external", "place": "right" },
    { "id": "returns", "label": "Returns service", "kind": "service" },
    { "id": "fees", "label": "Late fees", "kind": "service" },
    { "id": "store", "label": "Bike store", "kind": "database", "place": "bottom" }
  ],
  "edges": [
    { "from": "app", "to": "returns", "label": "end the hire" },
    { "from": "docks", "to": "returns", "label": "bike docked", "kind": "async" },
    { "from": "returns", "to": "fees" },
    { "from": "returns", "to": "store", "label": "save return" },
    { "from": "fees", "to": "store" }
  ]
}
```

The rule Structa keeps, in every picture it draws:

- No other card lies further toward that edge than a placed card. Others may reach just as far and line up with it, so several cards can share one edge.
- With `"groupAreas": true`, the rule holds inside the card's own area box: no other card or area box in it lies further that way. A card in no area keeps to the edge of the whole picture.
- The notes `about` a card go with it, and a note about a card can't be placed itself. A note about nothing can.

Lines along the flow still keep their cards in order: going `down`, a line's `from` card sits above its `to` card, and going `right`, left of it. In a class diagram these lines are `inherits` and `implements`, parent first; associations, compositions, aggregations and dependencies don't order their cards. So going `down`, a card such a line comes into can't be `top`, and a card one leaves can't be `bottom`. Going `right`, the same goes for `left` and `right`. Two exceptions: a line that closes a loop may run back, and with `"groupAreas": true` only the cards in the placed card's area count, so a line from a card outside it may come in, and a line may leave it for a card outside. Should the layout find no room for that when the lines join that outside card to another card in its area, Structa refuses the hint instead. Structa refuses a hint it can't keep and names the line in the way.

## Placing a card next to another

Give `place` an object instead, with one of `above`, `below`, `left` or `right` naming another card's id, to keep the card on that side of that card. Use it for cards a reader reads together, such as two ways into a system side by side, or a service and the one it hands over to. It mixes with edge hints.

```json
{
  "type": "architecture",
  "title": "Bike hire: paying for a ride",
  "nodes": [
    { "id": "app", "label": "Hire app", "kind": "ui" },
    { "id": "kiosk", "label": "Dock kiosk", "kind": "ui", "place": { "right": "app" } },
    { "id": "rides", "label": "Rides service", "kind": "service" },
    { "id": "fees", "label": "Ride fees", "kind": "service", "place": { "below": "rides" } },
    { "id": "cards", "label": "Card checks", "kind": "external", "place": { "right": "fees" } },
    { "id": "store", "label": "Ride records", "kind": "database", "place": "bottom" }
  ],
  "edges": [
    { "from": "app", "to": "rides", "label": "start a ride" },
    { "from": "kiosk", "to": "rides" },
    { "from": "rides", "to": "fees", "label": "end the ride" },
    { "from": "rides", "to": "cards", "label": "check card" },
    { "from": "fees", "to": "store" },
    { "from": "rides", "to": "store" }
  ]
}
```

The rule Structa keeps, in every picture it draws, here for a card `below` another, and the same way round for the other sides:

- Its top edge is below the other card's bottom edge, and the two overlap across by at least half the narrower card's width.
- Nothing lies between them: no other card, except the notes about the two, and no area box, except the boxes holding both.
- The gap between them is the usual gap between cards, wider only to make room for a label or counts on a line between them, for the notes about the two, for other cards placed next to them, or for cards the lines put after one of the two and before the other along the flow, or between one of them and the edge their block is placed at. Those other cards sit beside the gap, never in it.

Each side of a card holds one card, so two cards can't both be `below` one card: put the second below the first. Structa refuses hints that contradict each other, such as two on one side of a card, or hints that go round in a loop, such as a card left of a second, the second left of a third, and the third left of the first. A card next to one placed at an edge, or next to a card next to it, can't go further toward that edge. A note about a shape sits beside that shape, so it can't be placed, nor have a card placed next to it. With `"groupAreas": true`, the two cards must be in the same area.

Lines along the flow still keep their order. Going `down`, a card can be `below` a card a line leads to it from, but not `above`, `left` or `right` of it, and not below it either when the lines lead from the first through some other card to the second, which would then sit between them. Going `right`, the same goes for `right`, `left`, `above` and `below`. Every line in architecture, flow and ER diagrams orders its cards like this, so two cards a line joins can only sit one after the other along the flow; in a class diagram only `inherits` and `implements` lines do. A line that closes a loop may run back. With `"groupAreas": true`, an area's box moves as one block, but it can sit beside two cards next to each other when the lines lead from one of them into the box and out of the box to the other: going `down`, the second card can be `below` the first, or beside it. The box stretches as far along the flow as that needs, unless something in it puts the card the lines come into it at above the one they leave it from, or level with it, such as a line or a hint between them. Lines that join a box both ways, to another box or to a card outside it, close a loop, so one of them may run back, and Structa picks which one so the hints hold. When the hints need every line round such a loop to run back, Structa refuses the hint that makes it so. Should the layout still find no room for a hint that needs a box to stretch or a line round such a loop to run back, Structa refuses it as though every line kept its order, naming the cards and lines in the way. Hints count together, too. Going `down`, with one card `right` of a second and a third `below` the second, a line from the third card to the first would run up, so Structa refuses the hint that makes it so. The same goes through cards placed at an edge: a card beside a `bottom` card is at the bottom too, so no line can leave it for another card in the same frame. Structa refuses a hint it can't keep, names the cards, hints and lines in the way, and reports every such problem at once. In rare cases the layout finds no room for hints these rules allow, such as when other cards placed next to the same cards, or a card's own notes, take its room, many labelled lines from a card to itself crowd round it, or the lines leave no room beside a card placed at an edge. Then Structa refuses the hint it can't keep, at that card's `place`, the same way: remove that hint, or, when other cards placed next to the same card, the card's own notes or its lines to itself take its room, move fewer cards there, or write fewer notes or lines to itself. When it lists several such hints, they're ways out to pick from rather than problems to fix each: removing one of them may be enough, so remove one and run it again. It never draws a picture that breaks a hint.

## Keeping labels short

Short labels keep cards small and the layout tidy.

- A card's `label` is a name of a few words. Put the detail in its `description`, one sentence drawn under the label.
- A line's `label` is a few words, such as "renew a loan" or "POST /renewals".
- A row's `text` can be a real signature, such as "renew(id: LoanId, days: int): void". A class's or table's name, its rows and its columns never wrap: a long one makes its card wider, so keep them short.
- For a method with more than a couple of params, give `text` the name alone, list each param in `params` and put the return type in `returns`. Structa adds the brackets, commas and colon, keeps a signature that fits the standard card width on one line, and puts each param of a longer one on its own line, as code is. A long signature written whole in a method's `text` is set out the same way when its brackets match, but `params` is surer. With `params`:

```json
{
  "type": "class",
  "nodes": [
    {
      "id": "desk",
      "label": "LoanDesk",
      "methods": [
        { "text": "lend", "params": ["member: Member", "packet: SeedPacket", "until: Date"], "returns": "Loan", "visibility": "public" },
        { "text": "count", "params": [], "returns": "int", "visibility": "public" }
      ]
    }
  ]
}
```

## Limits

| What | At most |
| --- | --- |
| cards, in `nodes` | 500 |
| lines, in `edges` | 1000 |
| areas, in `areas` | 100 |
| rows in one card: `properties`, `methods` and `values` together, or `columns` | 100 |
| rows counted in `more` | 9999 |
| a diagram's `title`, or a card's `label` | 100 characters |
| a `description` | 300 characters |
| an area's `label` | 40 characters |
| a line's `label` | 60 characters |
| a class line's end counts, `fromLabel` and `toLabel` | 20 characters |
| a row's `text` | 200 characters |
| params in one method, `params` | 20, each at most 100 characters |
| a method's `returns` | 100 characters |
| a column's `name` or `type`, or the `fromColumn` and `toColumn` that name one | 100 characters |

A diagram that hits a limit is too big to read. Split it: draw an overview of the whole, then one diagram for each part that needs detail, such as one per area. Leave dull rows out and count them with `more`. If a PNG would be too large to draw, Structa says so: lower `--scale`, draw an SVG, or split the diagram.

## Themes of your own

A theme file changes Structa's colours. It starts from a built-in theme, named in `extends` (`light` when left out), and changes only the colours it gives, each written as "#rrggbb", such as "#1f883d". See-through amounts, such as `dotsOpacity`, are numbers from 0 to 1.

```json
{
  "extends": "dark",
  "background": { "color": "#0f1b2a" },
  "card": { "fill": "#16263a", "border": "#2b4563" },
  "text": { "normal": "#e4eef7", "muted": "#8fb3d1" },
  "status": { "new": { "color": "#2ec4a6", "badgeFill": "#2ec4a6", "badgeText": "#5fe0c4" } }
}
```

- `node structa.mjs theme dark` prints the whole dark theme, every colour named, to copy and change. `node structa.mjs theme light` prints the light one.
- `node structa.mjs schema theme` prints the theme file's schema, also saved as `theme.schema.json`, which describes every colour.
- `examples/themes/harbour.json` is a complete theme of its own.
- A mistake in a theme file is reported as a diagram's is, each problem on its own line after the file's name.
