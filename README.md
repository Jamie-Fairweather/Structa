# Structa

**Structa turns a JSON description of a diagram into a clean SVG or PNG.** You say what's in the diagram and how it connects. Structa works out where everything goes, draws it, and colour-codes what is new, changed or removed.

It is built for AI agents. The whole tool is one JavaScript file that runs on plain Node. Drop it into a skills folder and an agent can draw class, ER, flowchart and architecture diagrams with a single command, with nothing to install.

<p align="center">
  <img alt="An architecture diagram of a recipe app: UI, API, service, database, queue and job cards alongside class cards whose methods are marked new, changed or removed in green, amber and red." src="docs/images/architecture-classes-light.svg" width="640">
</p>

## What it does

- **Four diagram types:** class diagrams, ER (database) diagrams, flowcharts and architecture diagrams.
- **Automatic, compact layout:** cards are placed and lines are routed for you. The [Eclipse Layout Kernel](https://github.com/kieler/elkjs) makes a first arrangement, then Structa packs the cards closer together and draws every line again, aiming for a small picture from square to 16:9 wide (the order the lines set can still make it taller or wider). You never give coordinates, though you can ask for a card at an edge or next to another.
- **Change at a glance:** every card, row and line can be marked `new`, `changed`, `removed` or `unchanged`. Each gets its own colour and a badge, and removed parts stay in the picture, faded and struck through.
- **Areas:** group cards into areas such as "Admin portal", "API" and "Database". They show as a tag on each card, or as nested boxes.
- **Light and dark themes**, or **your own colours** in a theme file, with the fonts embedded, so diagrams look the same everywhere.
- **SVG or PNG:** PNG export is built in, with no browser or native libraries needed.
- **Strict, helpful errors:** a mistake in the JSON is reported with its exact location and a hint, all problems at once.
- **The same output every time:** with the same version of Structa, the same JSON always gives byte-for-byte the same image, so diagrams diff cleanly.

## A first diagram

Write the diagram as JSON:

```json
{
  "type": "flow",
  "title": "Making a cup of tea",
  "nodes": [
    { "id": "boil", "label": "Boil the kettle", "shape": "start" },
    { "id": "brew", "label": "Brew for four minutes", "shape": "step", "status": "changed" },
    { "id": "milk", "label": "Milk?", "shape": "decision" },
    { "id": "splash", "label": "Add a splash", "shape": "step", "status": "new" },
    { "id": "drink", "label": "Drink it", "shape": "end" }
  ],
  "edges": [
    { "from": "boil", "to": "brew" },
    { "from": "brew", "to": "milk" },
    { "from": "milk", "to": "splash", "label": "yes" },
    { "from": "milk", "to": "drink", "label": "no" },
    { "from": "splash", "to": "drink" }
  ]
}
```

Then draw it:

```sh
node structa.mjs tea.json -o tea.png
```

<p align="center">
  <img alt="The tea flowchart drawn by Structa, with the changed brewing step in amber and the new milk step in green." src="docs/images/quick-start-light.svg" width="300">
</p>

## Examples

A few highlights, each drawn from a file in [`examples/`](examples). **[EXAMPLES.md](EXAMPLES.md) shows all 20 examples, each in both the light and the dark theme.**

### Architecture: a change across a whole system

An admin portal, an API, services and a database, each drawn as a nested area box. Class cards show exactly which methods change; component cards stand for the UI, API, services, queue and database. From [`examples/architecture-change-map.json`](examples/architecture-change-map.json).

<p align="center">
  <img alt="An architecture diagram of a museum system, grouped into admin portal, API, services and database areas, with new, changed and removed parts colour-coded." src="docs/images/architecture-change-map-light.svg" width="560">
</p>

### Class: UML with change status, grouped by area

Classes with their members, inheritance, composition and aggregation, end counts such as `0..*`, and an abstract class in italics. Each class sits in the nested area box for the part of the system it belongs to. From [`examples/class-grouped.json`](examples/class-grouped.json).

<p align="center">
  <img alt="A UML class diagram of a bakery's online ordering, with classes in shop website, bakehouse, ovens and shop counter area boxes, and new, changed and removed members colour-coded." src="docs/images/class-grouped-light.svg" width="560">
</p>

### ER: a schema change

Tables with their columns, keys and types. Relationship lines land on the exact columns they join, with crow's-foot ends. From [`examples/er-status.json`](examples/er-status.json).

<p align="center">
  <img alt="An ER diagram adding loan reminders: a new reminders table, a changed loans table and a removed notice log table." src="docs/images/er-status-light.svg">
</p>

### Flowchart: swimlanes, decisions and notes

Who does each step, shown as nested area boxes. It uses every flowchart shape: start and end pills, steps, decisions, input/output, a subprocess and a note, with labelled and looping lines. From [`examples/flow-areas.json`](examples/flow-areas.json).

<p align="center">
  <img alt="A flowchart of a first violin lesson, split into pupil, music school, front desk and lesson room areas, with decisions, a loop back to tuning and a note." src="docs/images/flow-areas-light.svg" width="480">
</p>

You can also see every example on one local page by running `bun run gallery` (see [Developing Structa](#developing-structa)).

## Getting Structa

Structa ships as a ready-made **skill folder**:

| File | What it is |
|---|---|
| `structa.mjs` | the tool: the command line and the library |
| `elk.bundled.js` | the layout engine, elkjs, unchanged |
| `package.json` | one line that lets elkjs load anywhere |
| `structa.schema.json` | the JSON Schema for diagram files |
| `examples/` | a working example of every diagram type |
| `SKILL.md` | instructions that teach an agent to use Structa |
| `licenses/` | licences for Structa and everything it ships |

Each [GitHub Release](https://github.com/Jamie-Fairweather/Structa/releases) attaches this folder as `structa.zip`. Unzip it into your agent's skills directory and it's ready to use. You can also build it yourself; see [Developing Structa](#developing-structa).

All you need is **Node 20 or newer**. There is nothing to install, and nothing is fetched from the internet.

## Using it

### From the command line

```sh
node structa.mjs diagram.json -o diagram.png                   # draw a PNG
node structa.mjs diagram.json -o diagram.svg -o diagram.png    # both, from one layout
node structa.mjs diagram.json --theme dark -o diagram.png      # dark theme
node structa.mjs diagram.json --theme ours.json -o diagram.png # your own theme
node structa.mjs diagram.json --scale 4 -o diagram.png         # a larger PNG (default 2)
node structa.mjs diagram.json --no-embed-fonts -o diagram.svg  # a smaller SVG
node structa.mjs diagram.json > diagram.svg                    # no -o: SVG to stdout
node structa.mjs example architecture                          # print a working example
node structa.mjs schema                                        # print the JSON Schema
node structa.mjs theme dark > ours.json                        # a theme to make your own
```

Exit codes: `0` success, `1` bad input or a failed render (each problem on its own line on stderr), `2` bad usage. Run `node structa.mjs --help` for the full list.

### From JavaScript

```js
import { readFile } from "node:fs/promises";
import { render, StructaError } from "./structa.mjs";

try {
  const json = await readFile("diagram.json", "utf8");
  const { svg, png } = await render(json, { formats: ["svg", "png"], theme: "dark", scale: 2 });
} catch (error) {
  if (error instanceof StructaError) console.error(error.code, error.problems);
}
```

`render()` takes a JSON string or an object. Its options are:

- `formats`: `["svg"]` (default) and/or `"png"`;
- `theme`: `light` (default), `dark`, or a theme of your own as an object, written as a theme file is;
- `scale`: a PNG scale from 1 to 4 (default 2);
- `embedFonts`: `true` (default) or `false`.

It returns only the outputs you asked for: `svg` as a string and `png` as a `Uint8Array`. On failure it throws a `StructaError`, whose `code` is `INVALID_INPUT`, `INVALID_OPTIONS`, `TOO_LARGE` or `LAYOUT_FAILED` and whose `problems` list says what went wrong and where.

### Themes of your own

A theme file starts from `light` or `dark` and changes only the colours you give, grouped by what they colour:

```json
{
  "extends": "dark",
  "background": { "color": "#0f1b2a" },
  "card": { "fill": "#16263a", "border": "#2b4563" },
  "text": { "normal": "#e4eef7", "muted": "#8fb3d1" },
  "status": { "new": { "color": "#2ec4a6", "badgeFill": "#2ec4a6", "badgeText": "#5fe0c4" } }
}
```

`node structa.mjs theme dark` prints every colour of the dark theme to start from, and `node structa.mjs schema theme` prints the schema that describes each one. [`examples/themes/harbour.json`](examples/themes/harbour.json) is a complete example.

### From an agent

Put the skill folder in your agent's skills directory. `SKILL.md` teaches the agent:

- when each diagram type helps;
- how to write the JSON;
- how to mark changes honestly;
- when to group cards into areas;
- what to do when a diagram is too big.

## Writing diagrams

Every diagram is one JSON file with a `type` (`class`, `er`, `flow` or `architecture`), a list of `nodes`, and a list of `edges` between them. Every type shares the same building blocks:

- **`id` and `label`** on every node. Edges refer to nodes by id.
- **`status`**, optional, on cards, rows and lines: `new`, `changed`, `removed` or `unchanged`. A diagram with no statuses is drawn in plain neutral colours.
- **`areas`**, declared once, with `"area": "<id>"` on each card. Areas can nest by naming a `parent`. Set `"groupAreas": true` to draw them as boxes.
- **`title` and `description`**, drawn at the top-left.
- **`direction`**, `down` or `right`. With `place` below, the only layout settings; the order you list nodes in gently guides where the layout starts, though the layout may move loosely linked cards to keep the picture compact, inside their area boxes when they have them. Use `right` for a long chain of steps, which going `down` comes out as a tall strip.
- **`place`**, optional, on any node: `top`, `bottom`, `left` or `right` keeps the card at that edge of the picture, or of its own area's box when areas are drawn as boxes. Lines along the flow still keep their order, so Structa refuses a hint they rule out, such as `top` on a card a line comes into going down. An object such as `{"below": "store"}` instead keeps the card on that side of another card, overlapping it with nothing between them. Hints that contradict each other are refused too. In rare cases the layout can't find room for a hint the rules allow: then Structa refuses that hint at its card's `place` and suggests removing it. It never draws a picture that breaks a hint.

The best way to learn the rest is to start from `node structa.mjs example <type>` and check your file against the schema from `node structa.mjs schema`. A diagram can have up to 500 cards, 1,000 lines and 100 rows per card. Text is plain, in Latin-script letters and common symbols.

## Developing Structa

Structa is written in TypeScript and uses [Bun](https://bun.sh) for its dev tools. Tests run under Node, as agents run it.

```sh
bun install              # install dev tools and the commit-message hook
bun run test             # the full test suite (add a file path to run one file)
bun run typecheck        # type-check everything
bun run build            # build the skill folder into dist/structa/
bun run gallery          # draw every example, light and dark, into dist/gallery/index.html
bun run docs-images      # redraw the pictures in docs/images/ and rewrite EXAMPLES.md
bun run release          # build dist/structa.zip, as the release workflow does
```

Commits and PR titles follow [Conventional Commits](https://www.conventionalcommits.org). Pushing a version tag such as `v1.0.0` publishes a GitHub Release with the skill folder attached. [`AGENTS.md`](AGENTS.md) has the conventions for working on the code.

## Licence

Structa is [MIT licensed](LICENSE). The skill folder also ships:

- elkjs, the layout engine (EPL-2.0), kept as its own unmodified file;
- resvg-wasm, for drawing PNGs (MPL-2.0);
- the Inter and JetBrains Mono fonts (SIL Open Font Licence).

Their licences and source links are in the `licenses/` folder of every build.
