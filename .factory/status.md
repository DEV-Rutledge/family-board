# Family Board: status
product: family-board (Labs, type app)
stage: prove → ship
line: intake → validate → spec → plan → build → prove → ship → launch → operate
labs-kit: created from factory/labs-kit. Scan before every push: node <factory>/labs-kit/scan.mjs .

## Scope (Itz chose "Lite", 2026-12-20)
Board, repeating chores with turns and points, wall calendar, done list, backup, and an MCP endpoint so people connect their own AI.
Left out: email and calendar connectors, groceries, homeschool, news, languages, session recording, built-in AI keys.

## Log
- 2026-12-20: Written from scratch (the private board's modules are too tied together, and its prompts name real people and places). 27 tests, browser flow at 390 and 1280. One-click Claude Desktop extension built by the board itself. See docs/security-review.md.
