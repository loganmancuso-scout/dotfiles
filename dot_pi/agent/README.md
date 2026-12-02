# Pi Agent Configuration

## Summary

This directory is the chezmoi source for the work laptop's `~/.pi/agent/` configuration. It contains global instructions, skills, prompts, extensions, settings, and MCP configuration. The agent keeps human-facing project instructions in each repository's `README.md` and durable AI-facing project knowledge in **private Confluence classic pages** in Logan Mancuso's personal knowledge-base space: [Confluence space](https://scoutmotors.atlassian.net/wiki/spaces/~7120203372ec29fb12490d923a3749bcc385f8/overview?homepageId=612598028) (space ID `612597834`, homepage ID `612598028`). This space is always searched first and is the user-reviewed source of truth. Imported templates are used for new document types, with labels and structured metadata linking projects, document types, status, topics, Jira issues, and related Confluence pages.

## Deployment Instructions

### Before

- Work from the chezmoi source repository on an approved non-main branch; review `git status --short` and `git branch --show-current`.
- Confirm the Atlassian MCP server is connected (`pi mcp list`) and OAuth sign-in is valid. Do not copy tokens or secrets into source files.
- Read `docs/extensions.md` and relevant examples from the installed Pi package before modifying an extension.

### Deploy

```bash
chezmoi diff
chezmoi apply ~/.pi/agent/AGENTS.md ~/.pi/agent/settings.json ~/.pi/agent/skills ~/.pi/agent/prompts
pi mcp list
```

Only apply files you have reviewed; avoid applying unrelated in-progress chezmoi changes. Restart Pi or run `/reload` in an existing session for changed extensions, skills, prompts, and settings to take effect. For extensions with npm dependencies, run `npm install` in the installed extension directory when dependencies change.

### After

```bash
pi mcp list
chezmoi diff
```

Start a new Pi session in a project with an explicit Jira issue key. Confirm the session title uses `PE-123 : short description` (with the actual key), regardless of the repository; `pi-sessions` generates it using `sessions.autoTitle.prompt` in `settings.json`. A ticketless convention has **not** been chosen: without a key, the existing topic-based auto-title behavior continues. Never infer or invent an issue key.

## Notes

- **Project knowledge:** `AGENTS.md` defines exact-space-first lookup, Confluence topology, task/Jira synchronization, and safety. Templates come from Confluence, not local template directories. Agent-only helper scripts and working artifacts belong in each project’s `<project-root>/agent/`; project documentation outside Confluence belongs in the root `README.md` or `<project-root>/docs/`. `skills/scribe/SKILL.md` describes private Confluence writes, imported-template use, metadata/linkage, weekly Notepad task updates, and local disposable scratch; `skills/schema/SKILL.md` describes page hierarchy and calendar-week records; `skills/docs/SKILL.md` covers formatting. `prompts/closeout.md` points to the same workflow.
- **Private pages:** Always discover Atlassian operations, read space and content-format guidance, reuse existing pages, and set `private:true` on creation. Screen for credentials and legacy local source references before sending content. Page restrictions may still allow administrators to view content.
- **Migrated archive:** All 287 Markdown notes were reconciled: 268 were initially imported, 27 were later removed with the user-deleted `chezmoi` and `dotfiles` trees, 10 were imported after redaction, and 9 were excluded with deleted or archived projects. The approved flat layout has 322 current private descendants beneath **Projects** (251 notes and 71 supporting pages); 24 empty migration-created project containers are archived. **Documents** is top-level with **sasha-ateeb** beneath it. Complete final readback verified all 346 migration pages, both retained attachments, clean titles, exact parents, body integrity, `VIEW_RESTRICTED` privacy, and the absence of recreated project trees. The full local archive remains intact and is no longer the default durable write destination.
- **Credentials:** `secrets` uses 1Password `op`; arbitrary vault fields use `op`, while the 1Password MCP is limited to Environments. The optional service-account fallback uses an externally injected `OP_SERVICE_ACCOUNT_TOKEN` reference and batches sequential commands under one `op run` process. Temporary manifests may contain references only, never resolved secrets.
- **Other capabilities:** `debug` and `ops` cover investigation and infrastructure commands; `infra-access` covers passwordless SSH; optional browser automation lives under `extensions/browser/`.

## Tasks

- [ ] Obtain a user decision if a specific convention for **ticketless** session titles or session-page names becomes necessary.

## Known Issues

- Atlassian MCP and OAuth must be available to read or update durable project knowledge. If they fail, report the pending write; do not silently create a local substitute.
- `pi-sessions` is an installed npm package. Change its auto-title behavior through chezmoi-managed `settings.json`, not by editing installed `node_modules` files.
