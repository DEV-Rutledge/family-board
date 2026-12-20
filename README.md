# Family Board

A free to-do board and wall calendar for your family. It runs on your own computer, and the AI assistant you already use can help keep it up. I built one for my own house, and this is a lighter version for yours.

![Family Board with three lists of chores](docs/images/screenshot.png)
*Sample data. The Maple House is made up.*

- **Board:** lists for home, errands and school. Overdue things turn red, today's turn yellow.
- **Chores that come back:** daily, weekly, monthly. Kids can take turns, and the board remembers whose turn is next.
- **Points:** give a chore points. The count starts over every Monday.
- **Calendar:** birthdays, dentist visits and due dates, with your own photo for each month.
- **Your AI assistant:** tell Claude "add milk to errands" or ask "when did we last change the furnace filter?"

## Get it (about 5 minutes)
1. Install [Node.js](https://nodejs.org) (version 22.13 or newer). Pick the LTS download and click through it.
2. Download `family-board.zip` from the [latest Release](../../releases/latest) and unzip it somewhere you'll keep it.
3. Open a terminal in that folder. On Windows, type `cmd` in the folder's address bar and press Enter.
4. Run `npm install --omit=dev` once.
5. Run `npm start`, then open http://localhost:3000.
6. Type in the setup code from the terminal window, name your family, and pick two passwords: one for everyone, one for parents.

**Just want a look?** Run `npm run demo` instead of `npm start`. It opens a board full of sample chores and saves nothing.

**On phones and tablets:** start it with `npm run home`. The window shows an address like `http://192.168.1.20:3000` that works on your home wifi. Windows may ask to allow it; choose private networks only. The computer has to stay on.

## Connect your AI assistant
Open **Settings → AI assistants** and make a key. Choose "Only look" or "Add and finish tasks". Then:
- **Claude Desktop:** click **Download for Claude Desktop**, double-click the file, choose Install, and paste the key.
- **Claude Code:** copy the command the board shows you.
- **Other AI tools:** anything that can use an MCP server over HTTP with a key should work, including tools that run models on your own computer. Use the address `http://localhost:3000/mcp` and send the key as a Bearer token.

The assistant uses your own account with that company. The board never asks for your AI login or an API key.

An assistant can read the board, add and change tasks, finish them, undo that, and add events. It can't delete anything, change settings or download a backup. Turn its key off any time.

Claude on the web and in the phone app can't reach a board on your home computer, so those aren't supported yet.

## Do I need an account or a key?
No. The board works fully without any AI.

## What it sends, and where
Nothing, unless you connect an assistant. Then the assistant's company sees what the assistant reads, like anything else you show it. Details: [PRIVACY.md](PRIVACY.md).

## Good to know
- **Back it up.** Settings → Backup downloads everything in one file. To restore, stop the board, put that file at `data/family-board.db` (delete any `family-board.db-wal` and `family-board.db-shm` beside it), and start it again. Assistant keys aren't in backups, so make new ones.
- **Keep it at home.** On your home wifi the connection isn't encrypted. Don't open it to the internet unless you know how to put HTTPS in front of it (then set `TRUST_PROXY=1`).
- **Updating:** download the new version and copy your `data` folder into it.
- It doesn't connect to Google or Apple calendars.

## Please read
Family Board is a free project from Rutledge Logic. It isn't made or endorsed by Anthropic; Claude is Anthropic's. It is provided as is, without warranty (see [LICENSE](LICENSE)).

## For developers
- `npm test` runs the tests, including the Labs guard tests in `tests/labs.test.mjs` (keep those).
- `npx playwright install chromium` once, then `npm run e2e` uses the board in a real browser at phone and computer size.
- No build step. Pages are in `src/views.mjs`, storage in `src/store.mjs`, assistant tools in `src/mcp.mjs`.
- Settings: `PORT`, `HOST`, `DB_PATH`, `TRUST_PROXY`.
- [docs/security-review.md](docs/security-review.md) lists what was checked. Found a security problem? See [SECURITY.md](SECURITY.md).

## License
MIT. Built by Ryan at [Rutledge Logic](https://rutledgelogic.com). Free to use and change. The Space Grotesk font is under the SIL Open Font License ([public/fonts/OFL.txt](public/fonts/OFL.txt)).
