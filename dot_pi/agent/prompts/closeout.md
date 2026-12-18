---
description: Wrap up the session — git status, Confluence session record, README, handoff summary
---

Close out this session. Work through these steps in order and report results as you go.

## 1. Git status (read-only)

- `git branch --show-current`
- `git status --short`
- `git log --oneline main..HEAD` — commits not yet on `main`
- `git merge-base --is-ancestor HEAD main && echo merged || echo not-merged`
- `git rev-parse --abbrev-ref --symbolic-full-name @{u} 2>/dev/null`, then `git status -sb`
  for ahead/behind counts

Report: branch, clean/dirty, merged into `main` (yes/no), pushed (yes/no, ahead/behind).
Do not commit, push, or merge here. If anything is unmerged or unpushed, note it and get
explicit approval before step 3.

## 2. Record in Confluence

Load `scribe` and `schema`.

- Create or update the session page (Goal, Work Done, Findings, Next Steps) using the
  session title pattern in `schema`. Use the actual Jira key from the conversation if one
  exists; otherwise use the ticketless pattern. Never invent a key.
- Add a decision page for any significant decision; link it from `<project>-context`.
- Update gotchas, runbook, or context pages if this session changed them.
- Update the repository `README.md` for deployment or known-issue changes. On a non-main
  branch, README changes land on this branch.

## 3. Merge to main

Only if step 1 found unmerged or unpushed work and I approved proceeding:

- `/commit` any documentation changes from step 2 to the current branch
- Push the branch if not in sync
- Merge or open the PR to `main`

Skip if the branch was already clean, merged, and pushed.

## 4. Handoff summary

Produce a self-contained summary another agent or person can act on without this
conversation:

```markdown
## Handoff — <JIRA-KEY or project> — YYYY-MM-DD
**Outcome:** done | partially done | blocked
**What changed:** repos/branches/PRs, systems touched
**Verification:** how it was confirmed
**Open items:** remaining work, mapped to Jira subtasks where possible
**Needs a decision / action from the user:** …
**Records:** links to the Confluence session page and any decision/runbook pages
```

If the work is Jira-linked, offer to post this summary as a comment on the issue. Post
it only if I say yes.

## 5. Session identity

- Session ID: `$PI_SESSION_ID`
- Session name (may be empty):
  ```bash
  grep '"type":"session_info"' "$PI_SESSION_FILE" | tail -1 | jq -r '.name // "unnamed"'
  ```

Report both, plus the Confluence session page link, so the session can be found again
with `/resume` or `session_search`.
