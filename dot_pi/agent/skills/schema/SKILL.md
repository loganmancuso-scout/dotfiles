---
name: schema
description: >
  Single source of truth for the private Confluence knowledge-base topology: space IDs,
  folder IDs, page title patterns, templates, and update triggers. Use scribe for the
  write workflow and docs for authoring standards.
---

# Knowledge-base topology

Every other instruction file points here for Confluence locations. If an ID or pattern
below is wrong, fix it **here** rather than duplicating it elsewhere.

## Space

| Item | Value |
|---|---|
| Site / cloudId | `scoutmotors.atlassian.net` (resolve the cloudId once with `getAccessibleAtlassianResources`) |
| Space | Logan Mancuso's personal space — key `~7120203372ec29fb12490d923a3749bcc385f8`, ID `612597834` |
| Homepage | `612598028` — https://scoutmotors.atlassian.net/wiki/spaces/~7120203372ec29fb12490d923a3749bcc385f8/overview?homepageId=612598028 |

Search this exact space first (`space.key = "~7120203372ec29fb12490d923a3749bcc385f8"` in CQL).
Broaden to other spaces only when this search is insufficient.

## Folder layout

```text
<homepage 612598028>
├── knowledge-base/            folder 1989771349 — one folder per project
│   └── <project>/             folder
│       ├── <project>-context            page — start here
│       ├── <project>-runbook            page (some projects: <project>-runbooks-<slug>)
│       ├── <project>-gotchas            page
│       ├── <project>-scratch-YYYY-MM-DD page — promoted scratch notes
│       ├── <project>-sessions/          folder → <project>-sessions-… pages
│       ├── <project>-decisions/         folder → <project>-decisions-… pages
│       └── <project>-investigations/    folder → <project>-investigations-<slug>-{notes,handoff,runbook}
├── templates/                 folder 1989476597 — <type>.template pages
└── notepad/                   folder 1989476579 — human weekly planning
    └── YYYY/ → YYYY-MM-Month/ → YYYY-MM-Month-Week-NN   (live docs)
```

Confluence titles must be unique within the space, so **every page title is prefixed with
the project name**. Folders exist for hierarchy; titles carry the full path.

## Project identity

Walk up from `$PWD` to the nearest `.git` root; `<project>` is its basename (else the
basename of `$PWD`). Find the project folder under `knowledge-base` by exact title, then its
`<project>-context` page. Some work (e.g. multi-repo efforts like `production-network`) has a
project folder that is not a repository name — if no exact match exists, search titles with
`title ~ "<keyword>"` before concluding there is none.

## Page title patterns

| Purpose | Title | Parent |
|---|---|---|
| Project summary | `<project>-context` | `<project>` folder |
| Operational procedures | `<project>-runbook` | `<project>` folder |
| Gotchas | `<project>-gotchas` | `<project>` folder |
| Jira-linked session | `<project>-sessions-<JIRA-KEY>-YYYY-MM-DD-<topic>` | `<project>-sessions` folder |
| Ticketless session | `<project>-sessions-YYYY-MM-DD-<topic>` | `<project>-sessions` folder |
| Decision (ADR) | `<project>-decisions-YYYY-MM-DD-<slug>` | `<project>-decisions` folder |
| Investigation | `<project>-investigations-<slug>-notes` and `-handoff` | `<project>-investigations` folder |
| Promoted scratch | `<project>-scratch-YYYY-MM-DD` | `<project>` folder |

Use the actual Jira key from the conversation; never invent one. Create a missing
`-sessions`/`-decisions`/`-investigations` folder only when its first page is needed.
Preserve existing titles when updating older pages that predate these patterns.

## Templates

Before creating a page, read the matching template in the `templates` folder and follow its
structure: `context.template`, `session.template`, `adr.template`, `runbook.template`,
`gotchas.template`, `investigation.template`, `note.template`, `readme.template`,
`weekly.template`. Never invent a structure when a template exists.

| Type | Required sections |
|---|---|
| Context | Architecture, patterns, gotchas summary, past decisions, runbook links, open questions, recent sessions |
| Session | Goal, Work Done, Findings, Next Steps (+ Jira key and link when linked) |
| Decision | Status, Context, Decision, Rationale, Alternatives, Consequences |
| Investigation | Problem, Hypotheses, Attempts, Root Cause, Resolution, Prevention |

## Notepad (weekly planning)

The `notepad` tree is the human's day-to-day planning record. The coding agent only touches
it when explicitly asked. When asked: find the current week page, check adjacent weeks for
duplicates, preserve existing content and labels (`type/weekly`, `time/week/YYYY-Www`, …),
and link Jira issues by key and URL.

## Update triggers

| Event | Action |
|---|---|
| Work completed | Session page; link it from `<project>-context` → Recent Sessions |
| Architecture changed | Update `<project>-context` → Architecture |
| Significant decision | Decision page; link from context → Past Decisions |
| Gotcha discovered | Update `<project>-gotchas`; summarize in context |
| Ongoing investigation | Update investigation notes and handoff; link from context |
| Operational procedure changed | Update `<project>-runbook` |
| Reusable script written | `<project-root>/agent/`; link from the runbook |
| Deployment or known issues changed | Update the repository `README.md` (local, human-facing) |

Never put secret values or local filesystem paths in a Confluence page.
