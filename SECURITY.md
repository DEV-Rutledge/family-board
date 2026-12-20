# Security

## Reporting a problem
Please use GitHub's **private vulnerability reporting**: the "Report a vulnerability" button under this repo's Security tab. Please don't open a public issue for a security problem.

I'll read it as soon as I can. This is a free, spare-time project, so I can't promise a response time.

## What Family Board touches
- **Files:** one database file in its `data` folder, and a temporary copy while you download a backup.
- **Network:** it listens on your own computer only, unless you start it with `npm run home`. It never calls out to another server.
- **Assistants:** they get in only with a key you make, and only to the tools in `src/mcp.mjs`. None of those delete anything.
- **The Claude Desktop extension** talks only to the board address you give it. Your key isn't inside the file; Claude Desktop asks for it.

## Know the limits
- Home wifi traffic isn't encrypted. Use it on a network you trust.
- Anyone who can open the computer's files can read the database.
- Everyone with the family password can add, change and finish any task.
- An assistant reads what your family wrote. If someone types a trick into a task, the assistant might follow it. That's why assistants can't delete, and why "Only look" is the default.
