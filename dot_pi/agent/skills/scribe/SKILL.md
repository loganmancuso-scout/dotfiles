---
name: scribe
description: >
  Record project context, architectural decisions, session findings, and runbooks in
  private Confluence pages. Use after meaningful work, for a decision, or when the user
  asks to remember something. Local scratch is temporary, not durable knowledge.
---

# Scribe — private project knowledge

Load `schema` first: it holds the space, folder IDs, title patterns, and templates. This
skill covers **how** to read and write safely.

Pages are private but may still be visible to organization administrators. Never include
passwords, keys, tokens, other credentials, or local filesystem paths.

## Read (session start / pickup)

1. Resolve `<project>` and find its folder and `<project>-context` page per `schema`.
2. Read the context page silently; follow links to gotchas, runbook, and recent sessions
   only when relevant to the task.
3. When working a Jira issue, also search the space for the issue key
   (`text ~ "PE-123"`) to find prior sessions or investigations.

## Write

1. Search by exact title and parent before creating anything. Reuse existing pages.
2. Read the matching template from the `templates` folder and follow its structure.
3. Call `getContentFormatGuide` for the operation (`createConfluencePage` or
   `updateConfluencePage`) and follow any referenced guidance.
4. For updates, fetch the full body and current version/snapshot token first; preserve
   unaffected content, macros, links, and labels.
5. Create every new page with `private:true` under the correct folder.
6. Apply labels for project, document type, status, and topic. Link Jira issues by key
   and URL and related pages by explicit Confluence link.
7. Screen text for secrets and local paths; redact or omit instead of sending.
8. Read back the saved page: confirm body, parent, restriction, and no duplicate.

If the Atlassian MCP is unavailable or a write fails, report it and leave the note
pending. Never silently substitute a local knowledge store. No destructive Confluence
operations without explicit approval.

## Jira

Reading issues, subtasks, links, and comments is always fine. Commenting, creating,
editing, transitioning, assigning, or closing issues requires explicit user direction.

## What goes where

| What happened | Record in |
|---|---|
| Meaningful completed work | Session page |
| Significant architectural choice | Decision page, linked from context |
| Long-running investigation | Investigation notes + handoff |
| Operational procedure | Runbook |
| Non-obvious failure mode | Gotchas, summarized in context |
| Deployment or known-issue change | Repository `README.md` (follow `docs`) |

Keep only the most useful recent session links in the context page; older history stays
on its own pages. When finishing, report exactly which pages and README sections changed;
never claim a failed write succeeded. Documentation work never implies permission to commit.

## Scratch

Use disposable local scratch (outside the repo, or `/tmp`) for in-progress planning only.
Before wrapping up, promote useful findings to the pages above. Scratch worth retaining
verbatim becomes a `<project>-scratch-YYYY-MM-DD` page.
