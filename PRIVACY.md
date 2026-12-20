# Family Board privacy

Last updated 2026-12-20. Family Board is open source, so you can check every claim here against the code.

**The short version:** it runs on your computer. There are no accounts with me, no analytics and no ads. Rutledge Logic never receives anything from it.

## What it reads
Only what your family types in, and the calendar photos you choose.

## What leaves your device
| When | What is sent | To whom |
|---|---|---|
| You use the board | Nothing | Nobody. Pages, fonts and scripts all come from your own computer. |
| You connect an AI assistant and it uses the board | What it reads: people's names, lists, tasks, notes, events and points | The company behind that assistant, under your own account and its terms |

If you use an assistant that runs on your own computer, that part stays home too.

## What is stored, and where
- Everything is in one file on your computer: `data/family-board.db`. It isn't encrypted, so protect the computer it's on.
- Passwords and assistant keys are stored only as hashes, not as text you could read.
- Calendar photos are shrunk in your browser first, which also removes hidden details such as where they were taken.
- One cookie keeps you logged in for 60 days.
- A backup holds your tasks, events, photos and the password hashes. It leaves out logins and assistant keys.

To delete everything, stop the board and delete the `data` folder.

## Children
If kids use the board, their names and chores are in that file. Use nicknames if you plan to connect an assistant and would rather not share real names.

## Questions or problems
Open an issue on this repo. For a security problem, see [SECURITY.md](SECURITY.md).

This page describes how the software works. It isn't legal advice.
