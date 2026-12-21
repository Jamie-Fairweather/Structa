# Structa

Structa turns a JSON description of a diagram into a picture: it places every card and routes every line itself. These are the words its code, docs and issues use for what's drawn and how it's laid out.

## What's drawn

**Node**:
One item in a diagram's JSON `nodes`, such as a class, a table, a step or a component. Drawn as a card.

**Edge**:
One item in a diagram's JSON `edges`, joining two nodes. Drawn as a line.

**Card**:
A node as drawn: a box, or a shape such as a diamond, with its label and any rows.
_Avoid_: node (for the drawn box), box, shape

**Line**:
An edge as drawn: a right-angled route from one card to another, with any label and end marks.
_Avoid_: edge (for the drawn route), arrow, connector (except a note's)

**Row**:
One property, method, value or column listed inside a class or table card.

**Note**:
A flowchart aside, drawn beside the step it's `about` and joined to it by a short connector. Not a step in the flow.

**Status**:
Whether a card, row or line is `new`, `changed`, `removed` or `unchanged`, shown by colour and a badge.

**Badge**:
The small label on a card or row that names its status.

**Count**:
The text beside a class line's end, such as `1` or `0..*`, saying how many are at that end. An ER line shows its cardinality with a crow's-foot mark instead.
_Avoid_: multiplicity

**Area**:
A named group of cards, such as a team or a part of a system. Areas can nest.

**Area tag**:
An area drawn as a small name on each of its cards' borders; the default.

**Area box**:
An area drawn as a box round its cards, nested as the areas are, with `"groupAreas": true`.
_Avoid_: group, swimlane (except when describing what it's used for)

## Layout

**Direction**:
Which way the diagram flows: `down` or `right`.

**Reading order**:
The order along the direction that lines along the flow keep: a step or call's `from` card comes before its `to` card, and for a class `inherits` or `implements` line the parent (its `to` card) comes first.

**Line along the flow**:
A line whose cards keep the reading order, such as a step to the next step, or a child class to its parent (the parent coming first).
_Avoid_: directed line

**Free line**:
A line that says nothing about where its cards go, such as a class association; it may run any way.

**Loop**:
Lines that lead from a card back round to it. One line in each loop may run back against the flow.

**Placement hint**:
A node's optional `place`: an edge hint or a next-to hint.
_Avoid_: constraint, pin

**Edge hint**:
A placement hint keeping a card at one edge of the picture, or of its own area box: `top`, `bottom`, `left` or `right`.

**Next-to hint**:
A placement hint keeping a card on one side of another card, with nothing between them: `above`, `below`, `left` or `right` of it.

**Next-to block**:
Cards joined by next-to hints, with their notes, which move together as one.

**Refusal**:
Structa declining an input it can't draw as asked, naming each problem's place in the JSON and a hint to fix it, rather than drawing something wrong.
_Avoid_: error (for this case), failure

**Layout failure**:
An error that means a bug in Structa rather than a problem with the input: `LAYOUT_FAILED`, never used for a refusal.

**Hard rule**:
A promise every picture keeps: cards never overlap; no line runs through a card it doesn't join; no label overlaps a card or another label; no line runs through an area's name; no line ends on a tag or badge; every card sits inside its own area box and area boxes never overlap; and every line along the flow that closes no loop keeps the reading order.

**ELK stage**:
The first layout stage: the Eclipse Layout Kernel lays the diagram out, deciding which cards sit near which and in what order. Its picture is also the last fallback, unless it breaks a hard rule: then the layout has a second go.

**Packing**:
The second layout stage: moving cards closer together, near the cards they're joined to, keeping the reading order and the placement hints.
_Avoid_: compaction

**Line drawing**:
The third layout stage: routing every line again round where packing put the cards, and placing the labels.
_Avoid_: routing (on its own), edge routing

**Compact layout**:
Packing and line drawing together, on top of the ELK stage. Its picture is kept only when it is no worse than ELK's, but on a second go it may be bigger.

**Second go**:
The layout run again in repair mode, when the first picture breaks a hard rule the layout can check, ELK fails, or a refused hint might be kept with repairs: ELK again without its compaction, loops and labels fitted round each other more carefully, and a picture bigger than ELK's allowed. Its picture is given only when it keeps those rules; otherwise the first go's result stands.
_Avoid_: retry (the layout's later attempts at keeping the placement hints), fallback

**Busy gap**:
A gap between cards with more lines through it than fit comfortably, which line drawing may ask packing to widen.
