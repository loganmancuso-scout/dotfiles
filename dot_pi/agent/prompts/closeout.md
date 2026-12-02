---
description: Wrap up the current session — git status, private Confluence notes, README, session title/ID
---

Close out this session. Work through these steps in order and report results as you go.

## 1. Git status

- `git branch --show-current` — what branch are we on
- `git status --short` — any uncommitted changes
- `git log --oneline main..HEAD` (or the current branch's merge-base) — commits not yet on `main`
- Check whether the current branch is merged into `main`: `git merge-base --is-ancestor HEAD main && echo merged || echo not-merged` (interpret carefully — this checks if HEAD is an ancestor of main, i.e. already merged)
- Check whether the branch is pushed and in sync with its upstream: `git rev-parse --abbrev-ref --symbolic-full-name @{u} 2>/dev/null` then `git status -sb` or `git log @{u}..HEAD` / `git log HEAD..@{u}` to see ahead/behind counts

Report clearly:
- current branch name
- clean or dirty working tree
- merged into `main`: yes/no
- pushed to upstream: yes/no, and ahead/behind counts if diverged

This step is read-only — do not commit, push, or merge anything here. If there are uncommitted changes, unpushed commits, or the branch isn't merged yet, note it and get explicit approval to proceed with the close-out — the actual commit/push/merge happens in step 3, after documentation, not now.

## 2. Document in private Confluence

Load the `scribe` skill. Using the work done this session:

- Record a session summary (goal, work done, findings, next steps) in the private project hierarchy. For a Jira-linked session, use its actual issue key from the conversation, from any repository; never invent a key. If this is ticketless, ask for a naming decision before creating a new session page; relevant context/runbook pages may still be updated.
- If a significant decision was made, add a private decision page and link it from the project context page.
- Update any existing project `README.md` with project-facing changes (deployment steps, known issues, tasks); do not put credentials or legacy source paths in Confluence pages.
- If the current branch is not `main`, README changes must land on this branch (commit them here only after explicit authorization) — not directly on `main` after merging.

## 3. Merge to main

Only if step 1 found unmerged/unpushed work and the user approved proceeding:

- If the README update in step 2 produced changes, run `/commit` to commit them to the current branch
- Push the branch to its upstream if not already in sync
- Merge or open the PR to `main` — this is the last git-affecting action of the close-out, so it includes the documentation commit from step 2

If the branch was already clean, merged, and pushed in step 1, skip this step.

## 4. Session identity

- Session ID: read `$PI_SESSION_ID`
- Session title: read the last `session_info` entry's `name` field from `$PI_SESSION_FILE`, e.g.:
  ```bash
  grep '"type":"session_info"' "$PI_SESSION_FILE" | tail -1 | jq -r '.name // "unnamed"'
  ```
  The `pi-sessions` auto-title package uses the prompt in `settings.json`. If an actual Jira key appears in the conversation, require `<ISSUE-KEY> : short description` (for example `PE-123 : fix Argo rollout`) even when working in another repository. If no key is available, do not invent one or apply a new ticketless convention; preserve existing title behavior and ask the user before changing ticketless naming.

Report both the session ID and the title plainly so this session can be found again in `/resume`.

## 5. Closing summary

Give a short (3-6 sentence) plain-language summary of what was accomplished this session, suitable as a final handoff note.
