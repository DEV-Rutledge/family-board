# Itz's checklist for Family Board

Claude created the repo **private** and opened the PR. Nothing is public until step 5.

- [ ] 1. **Read the evidence** in the PR: scan result (PASS), tests, screenshots at 390px and 1280px for UI, anything flagged "to read".
- [ ] 2. **Try it yourself** once, the way a stranger would: follow the README's "Get it" steps from a fresh download.
- [ ] 3. **Merge the PR** when `ci` and `gitleaks` are green.
- [ ] 4. **Tag the release:** `git tag v<version> && git push origin v<version>` (must match package.json; Claude can do it on your OK). The release workflow builds `family-board.zip`.
- [ ] 5. **Go public and list it:** Settings → Change visibility → Public. Then turn on private vulnerability reporting, secret scanning and push protection, Dependabot alerts, and a ruleset on `main` requiring `ci` and `gitleaks`. Add the `rutledge-free` topic. It shows on labs.rutledgelogic.com within an hour. Remove the topic to unlist.
- [ ] 6. **Look at the card** on the Labs site: screenshot, pitch, Download button.
