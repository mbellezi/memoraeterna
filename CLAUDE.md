# Repository instructions for AI coding agents

Before taking any action in this repository, read in order:

1. `RULES.md` — the small engineering contract that always applies.
2. `rules/index.md` — the routing table for domain rules and `STACK.md`.

Then load only what the task needs: the domain rules its rows name, and `STACK.md`
(approved technologies and exact dependency versions) only for a dependency or
version change. Do not read all of `rules/`.

`docs/plan.md` (about 100 KB) holds the target architecture, the roadmap and the
current phase. Never read it whole: read its first lines (the current phase), then
only the section the task needs (`grep -n '^##' docs/plan.md` gives the ranges).
