---
description: Pick up a Jira issue — gather its context and propose a plan (no changes)
argument-hint: "<JIRA-KEY> [extra context]"
---

Pick up Jira issue **${1:-<none>}** and propose a plan. This is read-only: do not edit files, run
mutating commands, or change anything in Jira or Confluence until I approve the plan.

## 0. Validate the key

The key given was: `${1:-<none>}`.

If it is `<none>`, empty, or not a Jira key (`[A-Z][A-Z0-9]+-[0-9]+`, e.g. `PE-123`), **stop
here**. Do not search Jira or guess a key from the conversation, the branch name, or recent
issues. Ask me for the key with `ask_user_question`, then continue with the key I give.
If I add text after the key, treat it as extra context for the pickup.

## 1. Read the issue

Load `scribe` and `schema`. Using the Atlassian MCP:

- Fetch $1 with full fields: summary, description, type, status, priority, assignee,
  reporter, labels, components, fix version, due date, and acceptance criteria.
- Read the parent (epic or story) if one exists, all subtasks, and linked issues
  (blocks / is blocked by / relates to). Note each one's status.
- Read the comments, newest first. Later comments often change the scope.
- Follow any Confluence links, attachments references, or URLs in the description.

## 2. Gather surrounding context

- Resolve the current `<project>` and read `<project>-context` per `schema`. If the issue
  clearly belongs to a different project, say so.
- Search the knowledge-base space for `$1` and for key terms from the summary to find
  prior sessions, investigations, decisions, gotchas, and runbooks.
- In the repository: check `git branch --show-current`, `git status --short`, the README,
  and the code or config areas the issue touches. Dispatch `scout` (code) or
  `investigator` (live systems) subagents for broad or multi-target recon.

## 3. Propose the plan

Report in this format, then stop and wait for approval:

### $1 — <summary>
**Status / type / priority:** …
**Labels / components:** …
**Parent / subtasks / links:** … (with statuses)

### Understanding
What is being asked, the definition of done, and any scope implied by comments or subtasks.

### Context found
Relevant Confluence pages (linked), prior sessions, gotchas, and current repository state.

### Plan
Numbered steps: files/systems affected, commands, verification for each step, and which
subtasks each step closes.

### Branch
Proposed name using the key, e.g. `feature/$1-short-description` or `fix/$1-short-description`.

### Risks and open questions
Anything ambiguous, blocked, or needing a decision from me.
