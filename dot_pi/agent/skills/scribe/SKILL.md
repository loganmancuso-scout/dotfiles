---
name: scribe
description: >
  Record project context, architectural decisions, session findings, and runbooks in
  private Confluence classic pages. Use after meaningful work, for a decision, or when
  the user asks to remember something. Local scratch is temporary, not durable knowledge.
---

# Scribe — Private project knowledge

Use Logan Mancuso's personal Confluence knowledge base first: https://scoutmotors.atlassian.net/wiki/spaces/~7120203372ec29fb12490d923a3749bcc385f8/overview?homepageId=612598028 (space ID `612597834`, key `~7120203372ec29fb12490d923a3749bcc385f8`, homepage `612598028`). This is the user-reviewed source of truth. Search this exact space before broader Atlassian searches. These pages are **private** and may still be visible to organization administrators; never include passwords, keys, credentials, tokens, or other sensitive values. Project `README.md` remains the human-facing document in the project root. If project information does not belong in the Confluence knowledge base, update the existing README or create a file under `<project-root>/docs/`; do not use local template directories.

## Project identity and page lookup

1. Walk up from `$PWD` to the nearest `.git` root; use its basename as the project name. If no repository exists, use the basename of `$PWD`.
2. Locate that project's page in the configured personal space. Reuse an existing page; search by exact title and ancestor before creating one. Do not create duplicates.
3. Before creating a document, search the space for the imported template matching its document type and use that template's structure and metadata fields.
4. Apply labels for project, document type, lifecycle/status, and topic; preserve explicit Jira issue keys and Confluence page links as relationships.
5. The imported archive uses classic pages titled `<project> / <subdirectory> / <filename>.md` beneath corresponding project and directory pages. Preserve that hierarchy when updating historical notes. Use descriptive unique titles within the space for new pages.
4. Read the project's `context.md` page (or equivalent project summary) to orient yourself. If missing, create it when useful information is learned; do not generate empty placeholder notes.

## Space topology and task synchronization

The personal space's **Notepad** page (currently ID `1942978568`) is the day-to-day planning hub. Calendar-week pages are operational task records and commonly use labels such as `type/weekly`, `audience/human`, `time/year/YYYY`, `time/month/YYYY-MM`, and `time/week/YYYY-Www`. Preserve links between adjacent weeks, existing tags, checkboxes, and frontmatter-style metadata.

Before adding or updating a task, identify the correct current week, inspect adjacent weeks, and search for an existing task or Jira key. Link the task to the Jira issue by key and URL and link supporting Confluence documents explicitly. Read the Jira summary and status when syncing. Do not change Jira status, assignment, resolution, or completion state unless the user explicitly requests that Jira action; a Confluence task update alone is not permission to mutate Jira.

## Atlassian MCP write safety

Before a Confluence write, discover the required operations, call `getConfluenceSpace` to confirm space ID and personal-space type, and call `getContentFormatGuide` using the relevant content-specific operation key (`createConfluencePage` or `updateConfluencePage`). Read referenced follow-up guidance when required. For existing pages, fetch the full body and current snapshot/draft token and preserve unaffected content, macros, and media. Use `private:true` on **every newly created page**. Read back saved content, check its hierarchy and view restriction, and confirm no duplicate page was made.

Do not put legacy source paths or references to a local notes tree in Confluence content. Treat imported templates as available, but never invent a new structure when a matching template exists. Review text and attachments for secrets before writing; redact or exclude suspect material instead of sending it. If Atlassian MCP is unavailable or a write fails, report the failure and leave the durable note pending. Do not silently substitute a local per-project knowledge store. No destructive Confluence operations without explicit approval.

## Documentation mode

| What happened | Where to record it |
|---|---|
| Significant architectural choice | `decisions / YYYY-MM-DD-<slug>.md`, linked from `context.md` |
| Meaningful completed work | `sessions / <Jira-key>-<date>-<topic>.md`, linked from `context.md` |
| Long-running investigation | `investigations / <slug> / notes.md` and `handoff.md`, linked from `context.md` |
| Operational procedure | `runbook.md`, linked from `context.md` |
| Non-obvious failure mode | `gotchas.md`, summarized or linked from `context.md` |
| Changed deployment or known issues | Project-root `README.md` (human-facing); update project context if relevant |

For sessions linked to an issue, use the **actual Jira issue key** regardless of repository, for example `PE-123-2026-12-01-short-topic.md`. Find the key in the user's request or ask; never guess one. Do not impose a ticketless naming scheme without the user's decision. Until one is agreed, capture the facts in context or the relevant runbook/decision page and ask how to name a separate ticketless session page.

A context page should concisely cover architecture, patterns, gotchas, past decisions, maintenance runbook links, open questions, and recent sessions. Session pages cover Goal, Work Done, Findings, and Next Steps. Decision pages cover Status, Context, Decision, Rationale, Alternatives, and Consequences. Investigation pages cover Problem, Hypotheses, Attempts, Root Cause, Resolution, and Prevention. Preserve useful imported frontmatter where applicable; new content may use Confluence headings and labels rather than mandatory YAML frontmatter.

For README edits, follow the `docs` skill and the project README's existing structure. Do not commit or merge as part of documentation mode unless separately authorized. When completing a session, report exactly which Confluence pages and README sections changed; never claim an unsuccessful write succeeded.

## Scratch mode

Use a disposable local scratch file only for incomplete planning or analysis; keep it outside durable source-controlled project notes. Its contents are not a project record. Before wrapping up, promote safe, useful findings to the private project pages above, and remove disposable scratch only when the user has not prohibited deletion. Agent-created helper scripts and working artifacts belong under `<project-root>/agent/`; reusable human/CI project scripts belong under `<project-root>/scripts/`. Document repeatable operations in the project's private runbook page. Never put resolved secrets in either location.

## Writing standards

Load `docs` for Markdown and code-comment standards. Use clear headings, short paragraphs, fenced code blocks with language labels, and tables for structured data. Prefer links to Confluence pages and Jira issues over references to local files. Keep only the most useful recent session links in `context.md` and preserve older history on its existing pages.
