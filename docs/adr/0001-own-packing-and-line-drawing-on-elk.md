# Our own packing and line drawing on top of ELK

ELK's layered layout left pictures mostly empty (cards filled 6–15% of the large test diagrams) and often long and thin, and no ELK setting fixed it: trying every relevant one gained about 8% at best and often made lines worse. So Structa keeps ELK as the first stage, which decides which cards sit near which and in what order, then runs two stages of its own: packing moves the cards closer together, aiming for a picture from square to 16:9 wide, and line drawing routes every line again with its own right-angle search over the free space. This is spec #63.

## Considered options

- **Tuning ELK alone.** Rejected: see above.
- **libavoid, or another third-party router.** Rejected: libavoid is LGPL, which brings obligations once it's bundled into the single `structa.mjs`, and its WebAssembly build is large. Line drawing is written from scratch instead.
- **Laying out both ways and keeping the squarer, or `direction: "auto"`.** Dropped: `direction` stays `down` or `right`, and the guide tells agents to use `right` for long chains.

## Consequences

- **Reading order.** A line ELK runs with the flow, and that closes no loop, keeps its cards in the reading order whatever packing does: a step or call's `from` card before its `to` card, and for a class `inherits` or `implements` line the parent (its `to` card) first. Free lines, such as associations, may go any way, and one line in each loop may run back.
- **Never worse than ELK.** A compact picture is kept only when it's no bigger than ELK's and its lines are no longer in all (or, for a flowchart, when its decision loops read better, at most a little bigger), and it never turns round a line that keeps the reading order. Otherwise the lines are drawn again round ELK's arrangement, and last of all ELK's own picture is given. So the ELK stage isn't dead code: its picture must keep every hard rule too, and the passes that keep its lines off area names and on the facing sides of tables stay.
- **Placement hints.** Cards can be placed at an edge or next to another card. A hint the reading order or the other hints rule out is refused, naming the cards and lines in the way. A hint the rules allow but the layout still finds no room for, which is rare, is refused at its card's `place` with a suggestion to remove it, as invalid input rather than as a bug in Structa.
- **Speed.** Layout is about as fast as we can reasonably make it without hurting the pictures; typical diagrams take under a second, but the largest allowed (500 cards) take longer than the spec's first aim of 10 seconds, as ELK alone takes longer than that for them.
