#!/usr/bin/env node
// Purpose: import the 19 previously excluded project notes after in-memory redaction or final exclusion.
// Usage: node scripts/import-redacted-project-notes.mjs --dry-run | --apply
// The script never logs or persists source bodies, matches, OAuth values, or raw server errors.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const mode = process.argv[2];
if (!['--dry-run', '--apply'].includes(mode) || process.argv.length !== 3) {
  throw Error('Usage: node scripts/import-redacted-project-notes.mjs --dry-run | --apply');
}

const pkg = '/opt/homebrew/Cellar/pi-coding-agent/1.5.2/libexec/lib/node_modules/@earendil-works/pi-coding-agent/node_modules/@earendil-works/pi-mcp/dist/index.js';
const url = 'https://mcp.atlassian.com/v2/mcp';
const cloudId = 'scoutmotors.atlassian.net';
const spaceId = '612597834';
const rootId = '1939734579';
const sourceRoot = path.join(os.homedir(), 'Documents/Notes/knowledge-base/projects');
const stateFile = path.resolve('tmp/pi-long-task/2026-12-01T15-28-22-938Z-b19dd9a3/migration-state.json');
const reportFile = path.resolve('tmp/pi-long-task/2026-12-01T15-28-22-938Z-b19dd9a3/REDACTED-NOTE-MIGRATION.md');
const baselineCount = 336;
const marker = '[REDACTED]';

const candidates = [
  'chezmoi / sessions / SCRATCH-2026-10-08-pi-agent-effectiveness.md',
  'dotfiles / context.md',
  'dotfiles / sessions / 2026-08-26-pi-mcp-adapter.md',
  'dotfiles / sessions / 2026-09-02-1password-mcp.md',
  'dotfiles / sessions / 2026-09-10-opencode-to-pi-migration.md',
  'dotfiles / sessions / SCRATCH-2026-07-08-opc-eod-handoff.md',
  'itplt-argo-application-deployments / context.md',
  'itplt-argo-application-deployments / decisions / 2026-07-21-kratos-postgres-predeploy.md',
  'itplt-argo-application-deployments / investigations / kratos-wrapper-postgres-secret / notes.md',
  'itplt-argo-application-deployments / sessions / 2026-07-21-ITPLT-5796-kratos-postgres-fix.md',
  'itplt-argo-infrastructure-deployments / sessions / SCRATCH-2026-11-17-grafana-oidc-plan.md',
  'itplt-terraform-adds / context.md',
  'itplt-terraform-adds / sessions / 2026-08-31-ca-root-to-subordinate-migration.md',
  'itplt-terraform-nutanix / context.md',
  'itplt-terraform-nutanix / sessions / 2026-08-28-csi-pcs-sa-drift-fix.md',
  'nutanix-ahv / context.md',
  'pe-observability-platform / sessions / SCRATCH-2026-11-13-nkp-core-clickhouse.md',
  'production-network / investigations / assembly-shop-wifi-mesh-bottleneck / handoff.md',
  'production-network / scratch-2026-10-13.md',
];
const projectExclusions = new Map([
  ['chezmoi', 'user-deleted-project'],
  ['dotfiles', 'user-deleted-project'],
  ['ollama', 'archived-project'],
  ['nutanix-nkp', 'archived-project'],
  ['itplt-terraform-nutanix', 'archived-project'],
  ['pe-observability-platform', 'archived-project'],
]);

if (candidates.length !== 19 || new Set(candidates).size !== 19) throw Error('Candidate manifest must contain 19 unique notes');
const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
const stateManifest = new Set([
  ...Object.keys(state.exclusions ?? {}),
  ...Object.entries(state.pages).filter(([, record]) => record.redactedImport).map(([key]) => key),
]);
const sortedManifest = [...stateManifest].sort();
if (sortedManifest.length !== 19 || sortedManifest.some((key, index) => key !== [...candidates].sort()[index])) {
  throw Error('Migration state does not contain the expected 19-note reconciliation manifest');
}
const eligibleKeys = candidates.filter(key => !projectExclusions.has(key.split(' / ')[0]));
const excludedKeys = candidates.filter(key => projectExclusions.has(key.split(' / ')[0]));
if (eligibleKeys.length !== 10 || excludedKeys.length !== 9) throw Error('Expected 10 eligible and 9 excluded notes');

const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const sourceFile = key => path.join(sourceRoot, ...key.split(' / '));
const keyParent = key => key.slice(0, key.lastIndexOf(' / '));
const basename = key => key.split(' / ').at(-1);
const escapeHtml = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const decodeHtml = value => value
  .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
  .replace(/&#x([\da-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
  .replaceAll('&#39;', "'").replaceAll('&quot;', '"').replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&');
const normalize = value => value.replaceAll('\r\n', '\n').replaceAll('\r', '\n');

const sensitiveName = String.raw`(?:password|passwd|pwd|client[_-]?(?:id|secret)|api[_-]?key|access[_-]?key(?:[_-]?id)?|access[_-]?token|refresh[_-]?token|auth[_-]?token|bearer[_-]?token|private[_-]?key|secret(?:[_-]?(?:key|value|name|ref))?|token|username)`;
const namedAssignment = new RegExp(String.raw`(\b${sensitiveName}\b\s*[:=]\s*)(?:\[REDACTED\]|"[^"]*"|'[^']*'|\x60[^\x60]*\x60|\$\{[^}]*\}|[^\s,;}\]]+)`, 'gi');
const commandArgument = new RegExp(String.raw`(--${sensitiveName})(?:=|\s+)(?:"[^"]*"|'[^']*'|\$\{[^}]*\}|[^\s]+)`, 'gi');
const queryArgument = new RegExp(String.raw`([?&]${sensitiveName}=)[^&#\s]+`, 'gi');
const personalPath = /(?:~|\/Users\/[^\s/]+)\/Documents\/Notes\/knowledge-base(?:\/[^\s)`"<>]*)?/gi;
const legacyPath = /(?:\/~)?(?:\/Users\/[^\s)`"<>]*\/)?(?:Documents\/Notes\/)?knowledge-base\/projects(?:\/[^\s)`"<>]*)?/gi;
const pemBlock = /-----BEGIN ([A-Z0-9 ]*(?:PRIVATE KEY|CERTIFICATE)[A-Z0-9 ]*)-----[\s\S]*?-----END \1-----/gi;
const pemBoundary = /-----(?:BEGIN|END) [^-\r\n]+-----/gi;
const opReference = /op:\/\/[^\s)`"'<>]*/gi;
const authorization = /(\bAuthorization\s*[:=]\s*)(?:Basic|Bearer)\s+[^\s,;}\]]+/gi;
const uriUserInfo = /([a-z][a-z0-9+.-]*:\/\/)[^\s/:@]+:[^\s/@]+@/gi;
const knownToken = /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bgh[pousr]_[A-Za-z0-9_]{20,}\b|\b(?:xox[baprs]-)[A-Za-z0-9-]{20,}\b|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/gi;
const longOpaque = /\b(?:[A-Fa-f0-9]{48,}|[A-Za-z0-9+/]{40,}={0,2})\b/g;

function redact(raw) {
  const counts = { pemBlocks: 0, credentialReferences: 0, namedValues: 0, authorizationValues: 0, opaqueValues: 0, legacyPaths: 0 };
  let body = normalize(raw);
  const replace = (regex, replacement, counter) => {
    body = body.replace(regex, (...args) => {
      counts[counter]++;
      return typeof replacement === 'function' ? replacement(...args) : replacement;
    });
  };
  replace(pemBlock, marker, 'pemBlocks');
  replace(pemBoundary, marker, 'pemBlocks');
  replace(opReference, marker, 'credentialReferences');
  replace(authorization, (_, prefix) => `${prefix}${marker}`, 'authorizationValues');
  replace(uriUserInfo, (_, prefix) => `${prefix}${marker}@`, 'authorizationValues');
  replace(commandArgument, (_, name) => `${name}=${marker}`, 'namedValues');
  replace(queryArgument, (_, prefix) => `${prefix}${marker}`, 'namedValues');
  replace(namedAssignment, (_, prefix) => `${prefix}${marker}`, 'namedValues');
  replace(knownToken, marker, 'opaqueValues');
  replace(longOpaque, marker, 'opaqueValues');
  replace(personalPath, marker, 'legacyPaths');
  replace(legacyPath, marker, 'legacyPaths');
  body = body.replace(/[ \t]+$/gm, '').replace(/\n{4,}/g, '\n\n\n').trimEnd() + '\n';
  return { body, counts };
}

function unsafeReasons(body) {
  const reasons = [];
  const checks = [
    ['pem-material', /-----BEGIN|-----END/i],
    ['credential-reference', /op:\/\//i],
    ['authorization-value', /\bAuthorization\s*[:=]\s*(?:Basic|Bearer)\s+(?!\[REDACTED\])/i],
    ['credential-in-uri', /[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i],
    ['known-token', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bgh[pousr]_[A-Za-z0-9_]{20,}\b|\b(?:xox[baprs]-)[A-Za-z0-9-]{20,}\b|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/i],
    ['opaque-value', /\b(?:[A-Fa-f0-9]{48,}|[A-Za-z0-9+/]{40,}={0,2})\b/],
    ['legacy-path', /knowledge-base\/projects|(?:~|\/Users\/[^\s/]+)\/Documents\/Notes\/knowledge-base/i],
  ];
  for (const [reason, regex] of checks) if (regex.test(body)) reasons.push(reason);
  for (const match of body.matchAll(new RegExp(namedAssignment.source, 'gi'))) if (!match[0].includes(marker)) reasons.push('named-value');
  for (const match of body.matchAll(new RegExp(commandArgument.source, 'gi'))) if (!match[0].includes(marker)) reasons.push('command-credential');
  return [...new Set(reasons)];
}

const prepared = eligibleKeys.map(key => {
  const file = sourceFile(key);
  const raw = fs.readFileSync(file, 'utf8');
  const redacted = redact(raw);
  const unsafe = unsafeReasons(redacted.body);
  if (unsafe.length) throw Error(`Sanitization rejected ${key}: ${unsafe.join(',')}`);
  if (!redacted.body.trim()) throw Error(`Sanitization produced an empty body for ${key}`);
  const parentKey = keyParent(key);
  const parent = state.pages[parentKey];
  if (!parent?.id || !parent.title || !parent.parentId || parent.archived) throw Error(`Missing retained parent for ${key}`);
  return { key, file, parentKey, parentId: String(parent.id), body: redacted.body, hash: sha(redacted.body), sourceHash: sha(raw), counts: redacted.counts };
});

const classification = candidates.map(key => projectExclusions.has(key.split(' / ')[0])
  ? { note: key, status: 'excluded', reason: projectExclusions.get(key.split(' / ')[0]) }
  : { note: key, status: 'eligible' });
if (mode === '--dry-run') {
  console.log(JSON.stringify({ candidates: candidates.length, eligible: prepared.map(({ key, parentKey, counts }) => ({ note: key, parent: parentKey, redactions: counts })), excluded: classification.filter(x => x.status === 'excluded') }, null, 2));
  process.exit(0);
}

const retainedBefore = Object.entries(state.pages).filter(([, record]) => record.title && record.parentId && !record.archived && !record.redactedImport);
if (retainedBefore.length !== baselineCount) throw Error(`Expected ${baselineCount} retained baseline pages, found ${retainedBefore.length}`);
const baselineIds = new Set(retainedBefore.map(([, record]) => String(record.id)));
const forbiddenProjects = new Set(projectExclusions.keys());
const forbiddenIds = new Set(Object.entries(state.pages).filter(([key]) => forbiddenProjects.has(key.split(' / ')[0])).map(([, record]) => String(record.id)));

const allKeysForTitles = [...retainedBefore.map(([key]) => key), ...eligibleKeys];
function conventionalTitle(key) {
  const name = basename(key);
  const matching = allKeysForTitles.filter(other => basename(other) === name).sort((a, b) => a.localeCompare(b));
  const existingWinner = matching.find(other => state.pages[other]?.title === name);
  const winner = existingWinner ?? matching[0];
  return key === winner ? name : `${name} (${keyParent(key)})`;
}
function alternateTitle(key, occupied) {
  const base = conventionalTitle(key);
  if (!occupied.has(base)) return base;
  for (let suffix = 2; suffix < 100; suffix++) {
    const candidate = `${base} [${suffix}]`;
    if (candidate.length <= 255 && !occupied.has(candidate)) return candidate;
  }
  throw Error(`No collision-safe title available for ${key}`);
}
function extractSavedBody(storage) {
  const match = storage.match(/^\s*<pre(?:\s[^>]*)?>([\s\S]*)<\/pre>\s*$/i);
  if (!match) throw Error('Saved body is not the expected complete preformatted document');
  const code = match[1].match(/^<code(?:\s[^>]*)?>([\s\S]*)<\/code>$/i);
  return normalize(decodeHtml(code ? code[1] : match[1]));
}
function safeReason(error) {
  const known = [
    'Saved body is not the expected complete preformatted document',
    'Imported page failed complete body readback',
    'Imported page has unexpected identity, title, parent, or space',
    'Imported page is not view-restricted',
    'Imported page is outside the expected hierarchy',
  ];
  return known.includes(error.message) ? error.message : 'verification_or_request_failed';
}
function renderReport(phase) {
  const importedRows = Object.entries(phase.imported).sort(([a], [b]) => a.localeCompare(b))
    .map(([note, result]) => `| \`${note}\` | \`${result.parent}\` | \`${result.title}\` | \`${result.pageId}\` |`);
  const excludedRows = Object.entries(phase.excluded).sort(([a], [b]) => a.localeCompare(b))
    .map(([note, result]) => `| \`${note}\` | ${result.reason} |`);
  return `# Redacted note migration\n\n## Result\n\n- Candidates reconciled: ${phase.totalCandidates}\n- Imported after in-memory redaction: ${phase.importedCount}\n- Excluded: ${phase.excludedCount}\n- Retained baseline pages: ${phase.baselineRetainedPages}\n- Final retained pages: ${phase.finalRetainedPages}\n- Complete readback, hierarchy, title, privacy, and content checks: passed\n- User-deleted and archived project containers created or populated: none\n- Source notes modified: no\n- Duplicate pages from interrupted import attempts archived: ${phase.archivedDuplicates.length}\n\n## Imported notes\n\n| Source note identifier | Normalized parent | Collision-safe title | Page ID |\n|---|---|---|---|\n${importedRows.join('\n')}\n\n## Excluded notes\n\n| Source note identifier | Reason |\n|---|---|\n${excludedRows.join('\n')}\n`;
}

const { McpClient, StreamableHttpTransport } = await import(pkg);
const auth = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.pi/agent/mcp-auth.json'), 'utf8'))[`mcp__jira|${url}`];
if (!auth?.tokens?.access_token || auth.tokensExpireAt < Date.now() + 120000) throw Error('MCP OAuth expired: refresh via pi mcp list');
const client = new McpClient({ name: 'redacted-project-notes-import', version: '1.0', requestTimeoutMs: 30000 });
function unwrap(result) {
  let value = result.structuredContent ?? result.content?.find(item => item.type === 'text')?.text;
  for (let index = 0; index < 4 && typeof value === 'string'; index++) {
    try { value = JSON.parse(value); } catch { break; }
  }
  if (result.isError || value?.error) throw Error(`MCP error (${value?.statusCode ?? 'unknown status'})`);
  return value?.data ?? value;
}
const call = async (name, args) => unwrap(await client.callTool(name, args, { timeoutMs: 30000 }));
const readPage = id => call('getConfluenceContent', { cloudId, content_id: id, detail: 'full', content_format: 'html' });
async function inventory() {
  let cursor;
  const pages = [];
  do {
    const result = await call('executeRead', { name: 'getConfluenceContentDescendants', cloudId, inputs: { contentId: rootId, depth: 10, limit: 250, ...(cursor ? { cursor } : {}) } });
    pages.push(...(result.results ?? []));
    cursor = result._links?.next ? new URL(result._links.next, 'https://scoutmotors.atlassian.net').searchParams.get('cursor') : result.nextCursor;
    if (pages.length > 1000) throw Error('Unexpectedly large Projects hierarchy');
  } while (cursor);
  return pages;
}
async function spaceTitles(spaceKey) {
  let cursor;
  const titles = new Map();
  do {
    const result = await call('searchConfluence', { cloudId, cql: `type=page AND space="${String(spaceKey).replaceAll('"', '\\"')}"`, limit: 100, ...(cursor ? { cursor } : {}) });
    for (const item of result.results ?? []) {
      const title = item.content?.title ?? item.title;
      const id = String(item.content?.id ?? item.id);
      if (titles.has(title) && titles.get(title) !== id) throw Error('Duplicate live page title in destination space');
      titles.set(title, id);
    }
    cursor = result._links?.next ? new URL(result._links.next, 'https://scoutmotors.atlassian.net').searchParams.get('cursor') : result.nextCursor;
  } while (cursor);
  return titles;
}
async function verifyImported(item, id, title) {
  const page = await readPage(id);
  if (String(page.id) !== id || page.title !== title || page.spaceId !== spaceId) {
    throw Error('Imported page has unexpected identity, title, parent, or space');
  }
  const savedBody = extractSavedBody(page.body?.value ?? '');
  if (sha(savedBody) !== item.hash || unsafeReasons(savedBody).length) throw Error('Imported page failed complete body readback');
  const restriction = await call('executeRead', { name: 'getConfluenceContentRestrictionState', cloudId, inputs: { contentId: id } });
  if (restriction.state !== 'VIEW_RESTRICTED') throw Error('Imported page is not view-restricted');
  const ancestors = await call('executeRead', { name: 'getConfluenceContentAncestors', cloudId, inputs: { contentId: id, limit: 20 } });
  const ancestorIds = (ancestors.results ?? []).map(record => String(record.id));
  if (!ancestorIds.includes(rootId) || !ancestorIds.includes(item.parentId)) throw Error('Imported page is outside the expected hierarchy');
  return { bodyHashVerified: true, parentVerified: true, titleVerified: true, privacyVerified: true, contentSafetyVerified: true };
}

try {
  await client.connect(new StreamableHttpTransport({ url, headers: { Authorization: `Bearer ${auth.tokens.access_token}` }, openGetStream: false }));
  for (const query of ['getConfluenceSpace', 'getContentFormatGuide', 'createConfluencePage', 'archiveConfluenceContent', 'getConfluenceContentDescendants', 'getConfluenceContentRestrictionState', 'getConfluenceContentAncestors']) {
    await call('discover', { query, limit: 1 });
  }
  const space = await call('executeRead', { name: 'getConfluenceSpace', cloudId, inputs: { spaceIdOrKey: spaceId } });
  if (space.id !== spaceId || space.type !== 'personal') throw Error('Unexpected destination space');
  for (const inputs of [{ toolName: 'createConfluencePage' }, { toolName: 'createConfluencePage', reference: 'page-html/v1/embeddings' }]) {
    await call('executeRead', { name: 'getContentFormatGuide', inputs });
  }

  const before = await inventory();
  const beforeIds = new Set(before.map(page => String(page.id)));
  if ([...baselineIds].some(id => !beforeIds.has(id))) throw Error('A retained baseline page is missing');
  if ([...forbiddenIds].some(id => beforeIds.has(id))) throw Error('A deleted or archived project page is live beneath Projects');
  const topLevelForbidden = before.some(page => String(page.parentId) === rootId && forbiddenProjects.has(page.title));
  if (topLevelForbidden) throw Error('A deleted or archived project container is live beneath Projects');

  const occupied = await spaceTitles(space.key);
  for (const page of before) {
    const id = String(page.id);
    if (occupied.has(page.title) && occupied.get(page.title) !== id) throw Error('Duplicate live page title in Projects hierarchy');
    occupied.set(page.title, id);
  }
  const imported = {};
  for (const item of prepared) {
    try {
      const stored = state.pages[item.key];
      let id = stored?.redactedImport ? String(stored.id) : undefined;
      let title = stored?.redactedImport ? stored.title : conventionalTitle(item.key);
      if (!id) {
        if (occupied.has(title)) {
          const occupiedId = occupied.get(title);
          const possible = await readPage(occupiedId);
          if (String(possible.parentId) === item.parentId) {
            try {
              if (sha(extractSavedBody(possible.body?.value ?? '')) === item.hash) id = occupiedId;
            } catch {
              id = undefined;
            }
          }
          if (!id) title = alternateTitle(item.key, occupied);
        }
        if (!id) {
          const body = `<pre>${escapeHtml(item.body)}</pre>`;
          const created = await call('createConfluenceContent', { cloudId, parent: { spaceId, parentContentId: item.parentId }, contentType: 'page', title, body: { format: 'html', value: body }, private: true });
          id = String(created.id ?? created.content?.id ?? '');
          if (!id) throw Error('Create returned no page ID');
          occupied.set(title, id);
        }
      }
      const verification = await verifyImported(item, id, title);
      state.pages[item.key] = { id, kind: 'note', hash: item.hash, title, parentId: item.parentId, redactedImport: true };
      delete state.exclusions[item.key];
      imported[item.key] = { pageId: id, title, parent: item.parentKey, redactions: item.counts, verification };
      fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
    } catch (error) {
      console.error(JSON.stringify({ failedNote: item.key, reason: safeReason(error) }));
      throw error;
    }
  }

  const excluded = Object.fromEntries(excludedKeys.map(key => [key, { reason: projectExclusions.get(key.split(' / ')[0]) }]));
  for (const [key, result] of Object.entries(excluded)) state.exclusions[key] = result.reason;
  let finalInventory = await inventory();
  const importedIds = new Set(Object.values(imported).map(result => result.pageId));
  const expectedIds = new Set([...baselineIds, ...importedIds]);
  const extras = finalInventory.filter(page => !expectedIds.has(String(page.id)));
  const archivedDuplicates = [...(state.redactedPhase?.archivedDuplicates ?? [])];
  for (const page of extras) {
    const item = prepared.find(candidate => {
      const base = conventionalTitle(candidate.key).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return String(page.parentId) === candidate.parentId && new RegExp(`^${base}(?: \\[\\d+\\])?$`).test(page.title);
    });
    if (!item) throw Error('Unexpected untracked page in final Projects hierarchy');
    const duplicate = await readPage(String(page.id));
    const duplicateBody = extractSavedBody(duplicate.body?.value ?? '');
    if (sha(duplicateBody) !== item.hash || unsafeReasons(duplicateBody).length) throw Error('Untracked page is not an exact safe duplicate');
    const restriction = await call('executeRead', { name: 'getConfluenceContentRestrictionState', cloudId, inputs: { contentId: String(page.id) } });
    if (restriction.state !== 'VIEW_RESTRICTED') throw Error('Untracked duplicate is not view-restricted');
    await call('executeWrite', { name: 'archiveConfluenceContent', cloudId, inputs: { contentId: String(page.id) } });
    archivedDuplicates.push({ pageId: String(page.id), title: page.title, reason: 'interrupted-import-duplicate' });
  }
  if (extras.length) finalInventory = await inventory();
  const finalIds = new Set(finalInventory.map(page => String(page.id)));
  if ([...baselineIds].some(id => !finalIds.has(id))) throw Error('A retained baseline page disappeared during import');
  if ([...importedIds].some(id => !finalIds.has(id))) throw Error('An imported page is missing from the final hierarchy');
  if ([...forbiddenIds].some(id => finalIds.has(id))) throw Error('A deleted or archived project page is live after import');
  if (finalInventory.length !== baselineCount + prepared.length) throw Error(`Final hierarchy count mismatch: ${finalInventory.length}`);
  if (Object.keys(imported).length + Object.keys(excluded).length !== candidates.length) throw Error('Final reconciliation does not account for all candidates');
  if (prepared.some(item => sha(fs.readFileSync(item.file, 'utf8')) !== item.sourceHash)) throw Error('A source note changed during import');

  state.redactedPhase = {
    completed: true,
    completedAt: new Date().toISOString(),
    totalCandidates: candidates.length,
    baselineRetainedPages: baselineCount,
    importedCount: Object.keys(imported).length,
    excludedCount: Object.keys(excluded).length,
    finalRetainedPages: finalInventory.length,
    imported,
    excluded,
    archivedDuplicates,
    verification: {
      allCandidatesReconciled: true,
      completeBodyReadback: true,
      normalizedHierarchy: true,
      collisionSafeTitles: true,
      allImportedPrivate: true,
      noCredentialMaterialOrLegacyPaths: true,
      baselineRetained: true,
      forbiddenProjectsNotRecreatedOrPopulated: true,
      sourceNotesUnchanged: true,
    },
  };
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
  fs.writeFileSync(reportFile, renderReport(state.redactedPhase));
  console.log(JSON.stringify({ candidates: candidates.length, imported: Object.keys(imported).length, excluded: Object.keys(excluded).length, baselineRetained: baselineCount, finalRetained: finalInventory.length, importedNotes: Object.entries(imported).map(([note, result]) => ({ note, parent: result.parent, title: result.title, pageId: result.pageId })), excludedNotes: Object.entries(excluded).map(([note, result]) => ({ note, reason: result.reason })), verification: state.redactedPhase.verification }));
} finally {
  await client.close();
}
