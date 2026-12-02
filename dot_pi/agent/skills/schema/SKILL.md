---
name: schema
description: >
  Quick reference for private Confluence project page hierarchy, names, and update triggers.
  Use scribe for the write workflow and docs for authoring standards.
---

# Project knowledge structure

The human-facing README lives in the project root. If information does not belong in Confluence, use the existing README or create documentation under `<project-root>/docs/`; do not use local template directories. The agent's shared home is `~/SourceControl/agent/`; reusable agent-wide helper scripts belong under `~/SourceControl/agent/scripts/`. Project-specific helper scripts and working artifacts belong under `<project-root>/agent/`. Durable AI-facing project knowledge lives in **private classic Confluence pages** in Logan Mancuso's personal knowledge-base space: https://scoutmotors.atlassian.net/wiki/spaces/~7120203372ec29fb12490d923a3749bcc385f8/overview?homepageId=612598028 (space ID `612597834`, homepage ID `612598028`). Search this space first. New pages must use `private:true`; reuse existing pages rather than duplicating them. Use Confluence templates and consistent labels/metadata for document type, project, status, topic, and Jira/Confluence relationships. See `/skill:scribe` for discovery, format guidance, secret screening, and verification before any write.

## Project identity

Find the nearest `.git` root from `$PWD` and use its basename as the project name. If none exists, use the basename of `$PWD`. Search for that project page beneath Projects before creating one.

## Space topology

The personal space is the knowledge-base root. **Notepad** (currently page ID `1942978568`) is the daily planning hub. Calendar-week pages beneath or linked from it hold day-to-day tasks and commonly carry labels such as `type/weekly`, `audience/human`, `time/year/YYYY`, `time/month/YYYY-MM`, and `time/week/YYYY-Www`. Weekly pages should retain their previous/next-week links and existing metadata.

Use explicit links between weekly tasks, Jira issues, project context, decisions, runbooks, investigations, and related documents. Before adding a task, inspect the current and adjacent week pages and search by Jira key/title to avoid duplicates. Jira synchronization reads issue summary/status, but Jira mutations require explicit user direction.

## Page hierarchy

| Purpose | Existing-archive page title beneath `<project>` |
|---|---|
| Project summary / context | `<project> / context.md` |
| Operational procedures | `<project> / runbook.md` |
| Gotchas | `<project> / gotchas.md` |
| Decision | `<project> / decisions / YYYY-MM-DD-<slug>.md` |
| Jira-linked session | `<project> / sessions / <Jira-key>-YYYY-MM-DD-<topic>.md` |
| Investigation | `<project> / investigations / <slug> / notes.md` and `handoff.md` |
| Human-facing project guide | `<project-root>/README.md` (local repository, not a Confluence page) |

Use the actual Jira issue key for linked work from **any** project (`PE-123 : short description` for Pi session titles). Do not invent an issue key. A ticketless *session-page naming convention* requires the user's decision; use an existing topical page temporarily or ask before creating a separate ticketless session page. Preserve existing page titles and nested directory pages.

## Update triggers

| Event | Action |
|---|---|
| Work completed | Add a session page and link it from `context.md` if a Jira issue key is available |
| Architecture changed | Update `context.md` → Architecture |
| Significant decision | Add a decision page; link from `context.md` → Past Decisions |
| Gotcha discovered | Update `gotchas.md`; summarize or link in `context.md` |
| Ongoing investigation | Update investigation notes and handoff, linked from context |
| Operational procedure changed | Update `runbook.md` and its context link |
| Script worth rerunning | Put it under `<project-root>/scripts/` (or shared tooling repo); link from Confluence runbook |
| Deployment or known issues changed | Update the repository `README.md` |
| Weekly task or Jira linkage changed | Update the appropriate Notepad calendar-week page, preserving labels and links |

For context pages, keep architecture, patterns, links, runbook, open questions, and recent sessions concise. Session pages use Goal, Work Done, Findings, Next Steps; decisions use Status, Context, Decision, Rationale, Alternatives, Consequences. New pages do not need mandatory YAML frontmatter; preserve useful metadata when editing existing pages. Use disposable local scratch for in-progress thinking, not durable local project records. Never include secret values or local source paths in Confluence pages.
