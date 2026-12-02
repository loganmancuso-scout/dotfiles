#!/usr/bin/env node
// Purpose: resumably rename imported Confluence pages to nested-tree labels without touching bodies.
// Usage: node scripts/normalize-project-page-hierarchy.mjs [max-pages]; 0 checks the hierarchy only.
// Never run the old importer until its title scheme and deleted-project safeguards are updated.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const pkg = '/opt/homebrew/Cellar/pi-coding-agent/1.5.2/libexec/lib/node_modules/@earendil-works/pi-coding-agent/node_modules/@earendil-works/pi-mcp/dist/index.js';
const { McpClient, StreamableHttpTransport } = await import(pkg);
const url = 'https://mcp.atlassian.com/v2/mcp';
const cloudId = 'scoutmotors.atlassian.net';
const spaceId = '612597834';
const rootId = '1939734579';
const chezmoiId = '1938456666';
const stateFile = path.resolve('tmp/pi-long-task/2026-12-01T15-28-22-938Z-b19dd9a3/migration-state.json');
const maxPages = Number(process.argv[2] ?? 60);
if (!Number.isInteger(maxPages) || maxPages < 0 || maxPages > 300) throw Error('max-pages must be 0..300');
const auth = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.pi/agent/mcp-auth.json')))[`mcp__jira|${url}`];
if (!auth?.tokens?.access_token || auth.tokensExpireAt < Date.now() + 120000) throw Error('MCP OAuth expired');
const client = new McpClient({ name: 'project-page-hierarchy', version: '1.0', requestTimeoutMs: 20000 });
const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
const save = () => fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
function unwrap(r) {
  let value = r.structuredContent ?? r.content?.find(x => x.type === 'text')?.text;
  for (let i = 0; i < 4 && typeof value === 'string'; i++) { try { value = JSON.parse(value); } catch { break; } }
  if (r.isError || value?.error) throw Error(`MCP error (${value?.statusCode ?? 'unknown status'})`);
  return value?.data ?? value;
}
const call = async (name, args) => unwrap(await client.callTool(name, args, { timeoutMs: 20000 }));
const read = (id, draft = false) => call('getConfluenceContent', { cloudId, content_id: id, detail: 'full', content_format: 'html', ...(draft ? { draft: true } : {}) });
const sha = body => crypto.createHash('sha256').update(body).digest('hex');
const semantic = body => sha(JSON.stringify({
  text: body.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim(),
  references: [...body.matchAll(/\b(href|src|data-(?:id|media-id|resource-id|extension-key|extension-type|collection|media-collection))="([^"]*)"/g)]
    .map(match => `${match[1]}=${match[2]}`).sort(),
}));
const preserved = (before, after) => sha(before) === sha(after) || semantic(before) === semantic(after);
const keyParent = key => key.includes(' / ') ? key.slice(0, key.lastIndexOf(' / ')) : null;
const basename = key => key.split(' / ').at(-1);
const excluded = key => state.pages[key]?.archived || key === 'dotfiles' || key.startsWith('dotfiles / ') || key.startsWith('chezmoi / ') || key === 'ITPlant';
const entries = Object.entries(state.pages).filter(([key]) => !excluded(key));
const byId = new Map(entries.map(([key, page]) => [String(page.id), key]));
if (byId.size !== entries.length) throw Error('Duplicate page ID in migration state');
const byBasename = new Map();
for (const [key] of entries) {
  const name = basename(key);
  if (!byBasename.has(name)) byBasename.set(name, []);
  byBasename.get(name).push(key);
}
const expectedTitle = new Map();
for (const [name, keys] of byBasename) {
  keys.sort((a, b) => a.localeCompare(b));
  // One bare basename per space; the rest retain their basename and a disambiguating parent path.
  // Redacted imports keep a verified numeric suffix when archived retry pages still reserve earlier titles.
  const winner = keys.find(key => state.pages[key].title === name) ?? keys[0];
  for (const key of keys) {
    const conventional = key === winner ? name : `${name} (${keyParent(key)})`;
    expectedTitle.set(key, state.pages[key].redactedImport ? state.pages[key].title : conventional);
  }
}
if (new Set(expectedTitle.values()).size !== entries.length || [...expectedTitle.values()].some(t => t.length > 255)) {
  throw Error('Target titles are not unique or exceed Confluence title length');
}
const expectedParent = key => {
  const parent = keyParent(key);
  return parent === null ? rootId : parent === 'chezmoi' ? chezmoiId : String(state.pages[parent]?.id ?? '');
};
async function inventory() {
  let cursor;
  const pages = [];
  do {
    const result = await call('executeRead', { name: 'getConfluenceContentDescendants', cloudId, inputs: { contentId: rootId, depth: 10, limit: 250, ...(cursor ? { cursor } : {}) } });
    pages.push(...(result.results ?? []));
    cursor = result._links?.next ? new URL(result._links.next, 'https://scoutmotors.atlassian.net').searchParams.get('cursor') : undefined;
    if (pages.length > 1000) throw Error('Unexpectedly large Projects tree');
  } while (cursor);
  return pages;
}

try {
  await client.connect(new StreamableHttpTransport({ url, headers: { Authorization: `Bearer ${auth.tokens.access_token}` }, openGetStream: false }));
  for (const query of ['getConfluenceSpace', 'getContentFormatGuide', 'updateConfluencePage', 'getConfluenceContentDescendants']) await call('discover', { query, limit: 1 });
  const space = await call('executeRead', { name: 'getConfluenceSpace', cloudId, inputs: { spaceIdOrKey: spaceId } });
  if (space.id !== spaceId || space.type !== 'personal') throw Error('Unexpected destination space');
  for (const inputs of [{ toolName: 'updateConfluencePage' }, { toolName: 'updateConfluencePage', reference: 'page-html/v1/embeddings' }]) {
    await call('executeRead', { name: 'getContentFormatGuide', inputs });
  }
  const pages = await inventory();
  const live = new Map(pages.map(page => [String(page.id), page]));
  if (live.size !== pages.length) throw Error('Duplicate content ID in live Projects tree');
  const missing = entries.filter(([, page]) => !live.has(String(page.id)));
  if (missing.length) throw Error(`Stored pages missing from live tree: ${missing.length}`);
  const misplaced = entries.filter(([key, page]) => String(live.get(String(page.id)).parentId) !== expectedParent(key));
  if (misplaced.length) throw Error(`Unexpected parent; not moving pages automatically: ${misplaced.length}`);
  // An unrelated live page occupying a target title must never be overwritten or silently renamed.
  const occupied = new Map(pages.map(page => [page.title, String(page.id)]));
  const conflict = entries.filter(([key, page]) => occupied.has(expectedTitle.get(key)) && occupied.get(expectedTitle.get(key)) !== String(page.id));
  if (conflict.length) throw Error(`Target titles currently occupied by different pages: ${conflict.length}`);
  if (maxPages === 0 && entries.some(([key, page]) => live.get(String(page.id)).title !== expectedTitle.get(key) || page.title !== expectedTitle.get(key) || page.parentId !== expectedParent(key))) {
    throw Error('Read-only hierarchy mismatch between live titles and migration state');
  }
  const order = entries.sort(([a], [b]) => a.split(' / ').length - b.split(' / ').length || a.localeCompare(b));
  let changed = 0, already = 0, failures = 0;
  for (const [key, record] of order) {
    if (changed >= maxPages) break;
    const id = String(record.id), target = expectedTitle.get(key), current = live.get(id);
    if (current.title === target && record.title === target && record.parentId === expectedParent(key)) { already++; continue; }
    try {
      if (![key, record.title, target].includes(current.title)) throw Error('Unexpected human-edited title');
      const published = await read(id);
      if (published.title !== current.title || published.spaceId !== spaceId || typeof published.body?.value !== 'string') throw Error('Published snapshot mismatch');
      const draft = await read(id, true);
      if (draft.title !== current.title || typeof draft.body?.value !== 'string') throw Error('Draft snapshot mismatch');
      // HTML rendering can differ between draft and published views; compare each independently
      const wasRenamed = current.title !== target;
      if (wasRenamed) {
        const result = await call('updateConfluenceContent', { cloudId, contentId: id, title: target, snapshotToken: draft.snapshotToken, minorEdit: true });
        if (result.ok !== true) throw Error(`Title update rejected: ${result.reason ?? 'unknown'}`);
      }
      const verified = await read(id);
      const verifiedDraft = await read(id, true);
      if (verified.id !== id || verified.title !== target || verified.spaceId !== spaceId || !preserved(published.body.value, verified.body?.value ?? '') ||
          verifiedDraft.id !== id || verifiedDraft.title !== target || !preserved(draft.body.value, verifiedDraft.body?.value ?? '')) {
        throw Error('Saved page, draft, or body failed readback');
      }
      const restriction = await call('executeRead', { name: 'getConfluenceContentRestrictionState', cloudId, inputs: { contentId: id } });
      if (restriction.state !== 'VIEW_RESTRICTED') throw Error('Saved page is not view-restricted');
      record.title = target;
      record.parentId = expectedParent(key);
      save();
      live.get(id).title = target;
      if (wasRenamed) changed++; else already++;
    } catch (e) {
      failures++;
      // Do not log bodies, raw server errors, access tokens, or note contents.
      const known = ['Unexpected human-edited title', 'Published snapshot mismatch', 'Draft snapshot mismatch', 'Saved page, draft, or body failed readback', 'Saved page is not view-restricted'];
      console.error(JSON.stringify({ failedId: id, reason: known.includes(e.message) || /^Title update rejected: (?:validation_failed|snapshot_stale)$/.test(e.message) ? e.message : 'verification_or_request_failed' }));
    }
  }
  const remaining = entries.filter(([key, page]) => page.title !== expectedTitle.get(key) || page.parentId !== expectedParent(key)).length;
  console.log(JSON.stringify({ tracked: entries.length, changed, verifiedAlready: maxPages === 0 ? entries.length : already, failures, remaining, skippedRemovedOrArchived: Object.keys(state.pages).filter(excluded).length }));
  if (failures) process.exitCode = 1;
} finally { await client.close(); }
