# Security review: 1.0.0

Reviewed 2026-12-20, before the first release. Family Board was written from scratch for this repo. It shares ideas, but no code, with the private board it's based on.

## Choices that keep it small
- Left out on purpose: email and calendar connections, AI keys, session recording, user accounts, and anything that calls another server.
- Three runtime dependencies: Express, the MCP SDK and zod. Storage is Node's built-in SQLite.

## What was checked
| Risk | What the code does | Test |
|---|---|---|
| A stranger claims a new board first | Setup needs a code printed only in the window that runs it, and works once | `setup needs the code` |
| Guessing passwords | scrypt hashes; 10 wrong tries per address in 15 minutes. Logging in with the family password doesn't reset the count, so it can't be used to keep guessing the parent one | `wrong passwords get throttled` |
| Kids reaching Settings | Deleting, keys, passwords and backups need the parent password, checked on the server | `the family password opens the board but not…` |
| Code hidden in a task name | Every value is escaped by default, and the content security policy blocks inline scripts | `text people type is shown as text` |
| Another website sending commands | Cross-site requests are refused by their Origin and Sec-Fetch-Site headers; cookies are HttpOnly and SameSite | `requests from other websites are refused` |
| Login sending you to a fake site | Only paths on the board itself are followed | `login never sends people to another site` |
| Dangerous uploads | Photos are recognized by their bytes (JPEG, PNG, WebP), up to 4 MB, never SVG or HTML | `photos: real images only` |
| Stolen keys or sessions | Only hashes are stored. Keys show once and can be turned off; changing a password logs others out | `a key is shown once`, `cookies are locked down` |
| An assistant doing too much | No delete tool exists. "Only look" keys don't get the changing tools at all | `assistants: …` |
| A leaked backup | Logins and assistant keys are removed from it | `a backup is a working copy` |
| SQL injection | Every query uses bound parameters | `search treats % and _ as plain characters` |

## Known limits
See "Know the limits" in [SECURITY.md](../SECURITY.md). Also:
- Behind a proxy without `TRUST_PROXY=1`, all visitors share one address for the password limit.
- The Claude Desktop extension isn't signed, so Claude Desktop may show a warning when installing it.

## Evidence
- `npm test`: 27 board tests, including a real MCP client and the unpacked extension, plus 5 Labs guard tests.
- `npm run e2e`: the whole flow in Chromium at 390 and 1280 px. No console errors, outside requests, sideways scrolling, targets under 44 px or text under 4.5:1 contrast.
- `npm audit`: 0 known problems on the review date.
- The extension's manifest passes Anthropic's `mcpb validate`.
- Not tested: installing the extension in Claude Desktop itself, and Safari.
