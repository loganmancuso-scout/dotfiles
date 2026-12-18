# Pi Agent Configuration

## Summary

This directory is the chezmoi source for the work laptop's `~/.pi/agent/` configuration: global instructions, skills, prompts, subagent profiles, extensions, settings, and MCP configuration. Pi is the **execution** agent: it investigates and carries out coding, infrastructure, and troubleshooting work. Intake and triage happen in M365 Copilot, and **Jira is the handoff between them**. Durable AI-facing knowledge lives in private pages in Logan Mancuso's personal Confluence space. The `skills/schema/SKILL.md` skill is the single source for its IDs, folder layout, and title patterns.

## Deployment Instructions

### Before

- Work on an approved non-main branch of the chezmoi source; review `git status --short`.
- Confirm the Atlassian MCP is connected and OAuth is valid. Never copy tokens into source files.
- Before modifying an extension, read `docs/extensions.md` and the relevant examples from the installed Pi package.

### Deploy

```bash
chezmoi diff ~/.pi/agent
chezmoi apply ~/.pi/agent/AGENTS.md ~/.pi/agent/skills ~/.pi/agent/prompts
```

Apply only reviewed files. Run `/reload` or restart Pi to pick up changes. For extensions with npm dependencies, run `npm install` in the installed extension directory when dependencies change.

### After

- Start a session in a repo and run `/pickup <JIRA-KEY>`. Confirm Pi reads the issue, subtasks, and `<project>-context`, then stops at a plan.
- Run `/closeout` and confirm it produces a session page title in the `schema` pattern and a handoff summary.

## Notes

- **Workflow:** `/pickup <KEY>` → approved plan → work on a `feature|fix|chore/<KEY>-…` branch → `/closeout` (Confluence session page, README, handoff summary, optional Jira comment with approval).
- **Knowledge layout:** `schema` holds the space ID, the `knowledge-base` / `templates` / `notepad` folder IDs, the `<project>-…` title patterns, and the template names. `scribe` holds the safe read/write procedure. `AGENTS.md` only points to them. Fix IDs in `schema` only.
- **Session memory:** auto-titling is disabled. Sessions are found again via `/resume`, `session_search` and `session_recall` (pi-sessions), and the Confluence session page. Observational memory compacts long sessions.
- **MCP:** only `atlassian` is enabled. The others in `mcp.json.tmpl` are toggled on as needed.
- **Credentials:** the `secrets` skill uses the 1Password `op` CLI; the 1Password MCP covers only Environments.
- **Other capabilities:** `debug`/`ops` cover investigation and infra commands; `infra-access` covers passwordless SSH; browser automation lives under `extensions/browser/`.

## Tasks

- [ ] Draft the M365 Copilot Studio triage agent and its Jira handoff format so issues arrive ready for `/pickup`.

## Known Issues

- Atlassian MCP/OAuth must be available to read or write knowledge. If it fails, Pi reports the pending write and does not create a local substitute.
- Older Confluence pages may predate the current title patterns; Pi preserves their titles when updating.
