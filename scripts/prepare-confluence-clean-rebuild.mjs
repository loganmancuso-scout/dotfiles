#!/usr/bin/env node
// Purpose: export a hash-only recovery inventory and validate the local clean-rebuild layout.
// Usage: node scripts/prepare-confluence-clean-rebuild.mjs [--check]
// This script is read-only against Confluence and never logs or persists page bodies, source bodies, or OAuth values.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const arguments_ = process.argv.slice(2);
const checkOnly = arguments_.length === 1 && arguments_[0] === '--check';
if (arguments_.length > 1 || (arguments_.length === 1 && !checkOnly)) {
  throw Error('Usage: prepare-confluence-clean-rebuild.mjs [--check]');
}

const pkg = '/opt/homebrew/Cellar/pi-coding-agent/1.5.2/libexec/lib/node_modules/@earendil-works/pi-coding-agent/node_modules/@earendil-works/pi-mcp/dist/index.js';
const { McpClient, StreamableHttpTransport } = await import(pkg);
const url = 'https://mcp.atlassian.com/v2/mcp';
const cloudId = 'scoutmotors.atlassian.net';
const spaceId = '612597834';
const sourceRoot = path.join(os.homedir(), 'Documents/Notes/knowledge-base/projects');
const outputDirectory = path.resolve('tmp/pi-long-task/2026-12-02T13-11-48-018Z-1f7a183b');
const recoveryManifestFile = path.join(outputDirectory, 'confluence-recovery-manifest.json');
const localManifestFile = path.join(outputDirectory, 'local-final-layout-manifest.json');
const capabilityFile = path.join(outputDirectory, 'atlassian-deletion-capability.json');
const contentTypes = ['page', 'live_doc', 'blogpost', 'whiteboard', 'database', 'embed', 'smart_link', 'folder', 'slide'];
const contentStatuses = ['current', 'archived'];
const excludedProjects = new Set(['chezmoi', 'dotfiles']);
const includedAttachmentKeys = new Set([
  'nutanix-ndb/reports/body_sapient-db-performance-verification.docx',
  'production-network/investigations/plant-tgw-srx-migration/plant-network-migration.pptx',
]);

const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const byteLength = value => Buffer.byteLength(value, 'utf8');
const cleanName = value => value.replace(/\.md$/i, '');
const normalize = value => value.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
const cursorFrom = result => {
  if (result.nextCursor) return result.nextCursor;
  if (!result._links?.next) return undefined;
  return new URL(result._links.next, 'https://scoutmotors.atlassian.net').searchParams.get('cursor') ?? undefined;
};
const stableObject = value => {
  if (Array.isArray(value)) return value.map(stableObject);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableObject(value[key])]));
};
const stableJson = value => JSON.stringify(stableObject(value));

function unwrap(result) {
  let value = result.structuredContent ?? result.content?.find(item => item.type === 'text')?.text;
  for (let index = 0; index < 6 && typeof value === 'string'; index++) {
    try { value = JSON.parse(value); } catch { break; }
  }
  if (result.isError || value?.error) {
    throw Object.assign(Error('MCP request failed'), { status: value?.statusCode ?? result.status });
  }
  return value?.data ?? value;
}

function parseDiscovery(result) {
  const raw = result.structuredContent ?? result.content?.find(item => item.type === 'text')?.text;
  if (typeof raw !== 'string') return unwrap(result);
  const json = raw.split('\n\nalso matched')[0];
  try { return JSON.parse(json); } catch { throw Error('MCP discovery response was not parseable'); }
}

const auth = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.pi/agent/mcp-auth.json'), 'utf8'))[`mcp__jira|${url}`];
if (!auth?.tokens?.access_token || auth.tokensExpireAt < Date.now() + 120000) {
  throw Error('MCP OAuth unavailable or expired; refresh via pi mcp login jira');
}
const client = new McpClient({ name: 'prepare-confluence-clean-rebuild', version: '1.0', requestTimeoutMs: 20000 });
const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function call(name, inputs) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return unwrap(await client.callTool(name, inputs, { timeoutMs: 20000 }));
    } catch (error) {
      const retryable = error.status === 429 || ['ECONNRESET', 'ETIMEDOUT', 'EPIPE'].includes(error.cause?.code) ||
        /fetch failed|request timed out/i.test(error.message);
      if (!retryable || attempt === 3) throw error;
      await sleep(error.status === 429 ? 15000 + attempt * 5000 : 1000 * (2 ** attempt));
    }
  }
  throw Error('Unreachable MCP retry state');
}

async function discover(query, limit = 100) {
  const result = await client.callTool('discover', { query, limit }, { timeoutMs: 20000 });
  if (result.isError) throw Error('MCP discovery failed');
  return parseDiscovery(result);
}

async function mapConcurrent(items, concurrency, callback) {
  const values = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      values[index] = await callback(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return values;
}

async function listContent(type, status) {
  const records = [];
  let cursor;
  do {
    const result = await call('executeRead', {
      name: 'listConfluenceContent',
      cloudId,
      inputs: { type, spaceId, status, limit: 250, ...(cursor ? { cursor } : {}) },
    });
    records.push(...(result.results ?? []));
    cursor = cursorFrom(result);
    if (records.length > 5000) throw Error(`Unexpectedly large ${type}/${status} inventory`);
  } while (cursor);
  return records;
}

async function listAttachments(contentId) {
  const records = [];
  let cursor;
  do {
    const result = await call('executeRead', {
      name: 'listConfluenceAttachments',
      cloudId,
      inputs: { contentId, limit: 250, ...(cursor ? { cursor } : {}) },
    });
    records.push(...(result.results ?? []));
    cursor = cursorFrom(result);
    if (records.length > 1000) throw Error(`Unexpectedly large attachment inventory for ${contentId}`);
  } while (cursor);
  return records;
}

async function inspectDeletionCapability() {
  const queries = [
    'delete Confluence content permanently',
    'delete Confluence page',
    'permanent delete',
    'trash Confluence content',
    'purge Confluence trash',
    'remove Confluence content',
    'archiveConfluenceContent',
    'unarchiveConfluenceContent',
  ];
  const results = [];
  let searchableCount;
  let totalCatalogSize;
  for (const query of queries) {
    const discovered = await discover(query);
    searchableCount ??= discovered.searchableCount;
    totalCatalogSize ??= discovered.totalCatalogSize;
    results.push({
      query,
      operationNames: (discovered.results ?? []).map(item => item.name).sort(),
    });
  }
  const operationNames = new Set(results.flatMap(result => result.operationNames));
  const permanentCandidates = [...operationNames].filter(name =>
    /(?:delete|purge|trash).*confluence|confluence.*(?:delete|purge|trash)/i.test(name));
  const permanentDeletionAvailable = permanentCandidates.some(name =>
    !/permission|reaction|watch|star|label|comment/i.test(name));
  return {
    schemaVersion: 1,
    checkedAt: new Date().toISOString(),
    endpoint: 'Atlassian MCP v2',
    catalog: { searchableCount: searchableCount ?? null, totalCatalogSize: totalCatalogSize ?? null },
    queries: results,
    permanentDeletionAvailable,
    permanentDeletionOperations: permanentDeletionAvailable ? permanentCandidates.sort() : [],
    archiveOperationAvailable: operationNames.has('archiveConfluenceContent'),
    unarchiveOperationAvailable: operationNames.has('unarchiveConfluenceContent'),
    conclusion: permanentDeletionAvailable
      ? 'Permanent deletion capability discovered; exact operation schema must be re-read immediately before use.'
      : 'No permanent content deletion or trash-purge operation is exposed in the searchable Atlassian MCP v2 catalog. Archive is not a substitute. Destructive follow-up is blocked.',
    destructiveFollowupBlocked: !permanentDeletionAvailable,
  };
}

function bodyMetadata(content) {
  const body = content?.body;
  let format = null;
  let value = '';
  let present = false;
  if (typeof body?.value === 'string') {
    value = body.value;
    format = body.format ?? body.representation ?? null;
    present = true;
  } else if (body && typeof body === 'object') {
    value = stableJson(body);
    format = body.format ?? body.representation ?? 'object';
    present = true;
  }
  return { present, format, sha256: sha256(value), bytes: byteLength(value), hashBasis: 'live-full-readback', exactRemote: true };
}

function archivedRecoveryFallbacks() {
  const migrationStateFile = path.resolve('tmp/pi-long-task/2026-12-01T15-28-22-938Z-b19dd9a3/migration-state.json');
  const flatManifestFile = path.resolve('tmp/pi-long-task/2026-12-01T20-25-00-639Z-6dfedb98/flat-layout-manifest.json');
  const applyStateFile = path.resolve('tmp/pi-long-task/2026-12-01T20-25-00-639Z-6dfedb98/flat-layout-apply-state.json');
  for (const file of [migrationStateFile, flatManifestFile, applyStateFile]) {
    if (!fs.existsSync(file)) throw Error(`Archived recovery evidence is missing: ${path.basename(file)}`);
  }
  const migrationState = JSON.parse(fs.readFileSync(migrationStateFile, 'utf8'));
  const flatManifest = JSON.parse(fs.readFileSync(flatManifestFile, 'utf8'));
  const applyState = JSON.parse(fs.readFileSync(applyStateFile, 'utf8'));
  const fallbacks = new Map();

  for (const page of flatManifest.pages.filter(item => item.operation === 'archive')) {
    const checkpoint = applyState.pages?.[page.id];
    const hash = checkpoint?.baselinePublished?.exact;
    if (!/^[a-f0-9]{64}$/.test(hash ?? '')) throw Error(`Archived checkpoint hash missing for ${page.id}`);
    fallbacks.set(String(page.id), {
      parentId: String(page.oldParentId),
      body: { present: true, format: 'html', sha256: hash, bytes: null, hashBasis: 'verified-pre-archive-live-checkpoint', exactRemote: true },
    });
  }

  for (const [sourceKey, page] of Object.entries(migrationState.pages).filter(([, item]) => item.archived)) {
    const expectedBody = `<p>Project notes for ${sourceKey}.</p>`;
    fallbacks.set(String(page.id), {
      parentId: String(page.parentId ?? flatManifest.space.projectsPageId),
      body: { present: true, format: 'html-template', sha256: sha256(expectedBody), bytes: byteLength(expectedBody), hashBasis: 'import-template-reconstruction', exactRemote: false },
    });
  }

  const importedContext = Object.entries(migrationState.pages).find(([sourceKey, page]) =>
    sourceKey.endsWith('/ context.md') && page.redactedImport && page.title?.startsWith('context.md (itplt-argo-application-deployments)'));
  if (!importedContext) throw Error('Archived duplicate recovery source is missing');
  const [, importedPage] = importedContext;
  for (const duplicate of migrationState.redactedPhase?.archivedDuplicates ?? []) {
    fallbacks.set(String(duplicate.pageId), {
      parentId: String(importedPage.parentId),
      body: { present: true, format: 'prepared-markdown', sha256: importedPage.hash, bytes: null, hashBasis: 'verified-equal-prepared-source', exactRemote: false },
    });
  }
  return fallbacks;
}

async function buildRecoveryManifest(space) {
  const listRequests = contentTypes.flatMap(type => contentStatuses.map(status => ({ type, status })));
  const inventories = await mapConcurrent(listRequests, 4, async request => ({
    ...request,
    records: await listContent(request.type, request.status),
  }));
  const listed = inventories.flatMap(inventory => inventory.records.map(record => ({
    ...record,
    inventoryType: inventory.type,
    inventoryStatus: inventory.status,
  })));
  const ids = new Set(listed.map(record => String(record.id)));
  if (ids.size !== listed.length) throw Error('A Confluence content ID appeared more than once in the inventory');

  const archivedFallbacks = archivedRecoveryFallbacks();
  const content = await mapConcurrent(listed, 4, async listedRecord => {
    const id = String(listedRecord.id);
    const isArchived = listedRecord.inventoryStatus === 'archived';
    let full;
    let attachments;
    try {
      attachments = await listAttachments(id);
      if (!isArchived) full = await call('getConfluenceContent', { cloudId, content_id: id, detail: 'full', content_format: 'html' });
    } catch (error) {
      throw Error(`Readback failed for ${listedRecord.inventoryType}/${listedRecord.inventoryStatus} content ${id} (${error.status ?? 'unknown status'})`);
    }
    if (!isArchived && (String(full.id) !== id || String(full.spaceId) !== spaceId)) throw Error(`Full readback mismatch for content ${id}`);
    const fallback = isArchived ? archivedFallbacks.get(id) : null;
    if (isArchived && !fallback) throw Error(`Archived content has no recovery evidence: ${id}`);
    const title = full?.title ?? listedRecord.title;
    if (typeof title !== 'string' || !title.length) throw Error(`Missing title for content ${id}`);
    return {
      id,
      type: full?.type ?? listedRecord.inventoryType,
      status: listedRecord.status ?? listedRecord.inventoryStatus,
      title,
      parentId: isArchived ? fallback.parentId : full.parentId == null && listedRecord.parentId == null ? null : String(full.parentId ?? listedRecord.parentId),
      body: isArchived ? fallback.body : bodyMetadata(full),
      attachments: attachments.map(attachment => ({
        id: String(attachment.id),
        title: attachment.title,
        status: attachment.status ?? 'current',
        mediaType: attachment.mediaType ?? null,
        fileSize: attachment.fileSize ?? null,
      })).sort((left, right) => left.id.localeCompare(right.id)),
    };
  });
  content.sort((left, right) => left.type.localeCompare(right.type) || left.status.localeCompare(right.status) || left.id.localeCompare(right.id));

  const coverage = inventories.map(({ type, status, records }) => ({ type, status, count: records.length }));
  const byTypeStatus = Object.fromEntries(coverage.map(item => [`${item.type}:${item.status}`, item.count]));
  const bodyHashCoverage = content.filter(item => /^[a-f0-9]{64}$/.test(item.body.sha256)).length;
  if (bodyHashCoverage !== content.length) throw Error('Body hash coverage is incomplete');
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    space: {
      id: String(space.id),
      key: space.key,
      type: space.type,
      homepageId: String(space.homepageId),
    },
    policy: {
      bodiesPersisted: false,
      credentialsPersisted: false,
      bodyHashAlgorithm: 'sha256',
      coveredTypes: contentTypes,
      coveredStatuses: contentStatuses,
      attachmentBinariesPersisted: false,
      archivedReadbackLimitation: 'Atlassian MCP listed archived content but getConfluenceContent returned 404. Archived hashes and parents use prior verified checkpoints or explicitly marked reconstruction evidence.',
      note: 'This is a hash-only recovery inventory. It intentionally contains no content bodies or attachment binaries.',
    },
    summary: {
      contentItems: content.length,
      bodyHashes: bodyHashCoverage,
      liveFullReadbackHashes: content.filter(item => item.body.hashBasis === 'live-full-readback').length,
      archivedExactCheckpointHashes: content.filter(item => item.body.exactRemote && item.body.hashBasis !== 'live-full-readback').length,
      archivedReconstructedHashes: content.filter(item => !item.body.exactRemote).length,
      attachments: content.reduce((sum, item) => sum + item.attachments.length, 0),
      byTypeStatus,
    },
    content,
  };
}

const marker = '[REDACTED]';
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
  const counts = { pem: 0, references: 0, namedValues: 0, authorization: 0, opaque: 0, paths: 0 };
  let body = normalize(raw);
  const replace = (regex, replacement, counter) => {
    body = body.replace(regex, (...values) => {
      counts[counter]++;
      return typeof replacement === 'function' ? replacement(...values) : replacement;
    });
  };
  replace(pemBlock, marker, 'pem');
  replace(pemBoundary, marker, 'pem');
  replace(opReference, marker, 'references');
  replace(authorization, (_, prefix) => `${prefix}${marker}`, 'authorization');
  replace(uriUserInfo, (_, prefix) => `${prefix}${marker}@`, 'authorization');
  replace(commandArgument, (_, name) => `${name}=${marker}`, 'namedValues');
  replace(queryArgument, (_, prefix) => `${prefix}${marker}`, 'namedValues');
  replace(namedAssignment, (_, prefix) => `${prefix}${marker}`, 'namedValues');
  replace(knownToken, marker, 'opaque');
  replace(longOpaque, marker, 'opaque');
  replace(personalPath, marker, 'paths');
  replace(legacyPath, marker, 'paths');
  body = body.replace(/[ \t]+$/gm, '').replace(/\n{4,}/g, '\n\n\n').trimEnd() + '\n';
  return { body, counts };
}

function unsafeReasons(body) {
  const checks = [
    ['pem-material', /-----BEGIN|-----END/i],
    ['credential-reference', /op:\/\//i],
    ['authorization-value', /\bAuthorization\s*[:=]\s*(?:Basic|Bearer)\s+(?!\[REDACTED\])/i],
    ['credential-in-uri', /[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i],
    ['known-token', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bgh[pousr]_[A-Za-z0-9_]{20,}\b|\b(?:xox[baprs]-)[A-Za-z0-9-]{20,}\b|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/i],
    ['opaque-value', /\b(?:[A-Fa-f0-9]{48,}|[A-Za-z0-9+/]{40,}={0,2})\b/],
    ['legacy-path', /knowledge-base\/projects|(?:~|\/Users\/[^\s/]+)\/Documents\/Notes\/knowledge-base/i],
  ];
  const reasons = checks.filter(([, regex]) => regex.test(body)).map(([reason]) => reason);
  for (const match of body.matchAll(new RegExp(namedAssignment.source, 'gi'))) if (!match[0].includes(marker)) reasons.push('named-value');
  for (const match of body.matchAll(new RegExp(commandArgument.source, 'gi'))) if (!match[0].includes(marker)) reasons.push('command-credential');
  return [...new Set(reasons)];
}

function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true })
    .sort((left, right) => left.name.localeCompare(right.name))
    .flatMap(entry => entry.isDirectory() ? walk(path.join(directory, entry.name)) : entry.isFile() ? [path.join(directory, entry.name)] : []);
}

function displayProject(project) {
  return project === 'Downloads' ? 'Documents' : project;
}

function buildLocalManifest() {
  if (!fs.existsSync(sourceRoot)) throw Error('Local project source archive is missing');
  const files = walk(sourceRoot);
  const markdownFiles = files.filter(file => file.toLowerCase().endsWith('.md'));
  const otherFiles = files.filter(file => !file.toLowerCase().endsWith('.md'));
  const relativeKey = file => path.relative(sourceRoot, file).split(path.sep).join('/');
  const markdown = markdownFiles.map(file => {
    const sourceKey = relativeKey(file);
    const [project, ...relativeParts] = sourceKey.split('/');
    if (excludedProjects.has(project)) return { sourceKey, project, status: 'excluded', reason: 'explicit-project-exclusion' };
    const raw = fs.readFileSync(file, 'utf8');
    const prepared = redact(raw);
    const unsafe = unsafeReasons(prepared.body);
    if (unsafe.length) return { sourceKey, project, status: 'excluded', reason: 'unsafe-after-redaction', unsafeReasons: unsafe };
    if (!prepared.body.trim()) return { sourceKey, project, status: 'excluded', reason: 'empty-after-redaction' };
    return {
      sourceKey,
      project,
      relativeParts,
      status: 'include',
      sourceSha256: sha256(raw),
      preparedBodySha256: sha256(prepared.body),
      preparedBytes: byteLength(prepared.body),
      redactions: prepared.counts,
    };
  });

  const attachments = otherFiles.map(file => {
    const sourceKey = relativeKey(file);
    const project = sourceKey.split('/')[0];
    if (excludedProjects.has(project)) return { sourceKey, status: 'excluded', reason: 'explicit-project-exclusion' };
    if (!includedAttachmentKeys.has(sourceKey)) return { sourceKey, status: 'excluded', reason: 'unsafe-or-unsupported-type' };
    return { sourceKey, status: 'include', sourceSha256: sha256(fs.readFileSync(file)), bytes: fs.statSync(file).size };
  });

  const includedNotes = markdown.filter(item => item.status === 'include');
  const records = [];
  const byKey = new Map();
  const ensure = (logicalKey, record) => {
    if (!byKey.has(logicalKey)) {
      const value = { logicalKey, ...record };
      byKey.set(logicalKey, value);
      records.push(value);
    }
    return byKey.get(logicalKey);
  };
  ensure('root/projects', { kind: 'root', title: 'Projects', parentLogicalKey: 'space/homepage', fixedTitle: true });
  ensure('root/documents', { kind: 'root', title: 'Documents', parentLogicalKey: 'space/homepage', fixedTitle: true });
  ensure('documents/sasha-ateeb', { kind: 'container', title: 'sasha-ateeb', parentLogicalKey: 'root/documents', fixedTitle: true });

  for (const note of includedNotes) {
    const { project, relativeParts, sourceKey } = note;
    if (project === 'sasha-ateeb') {
      let parent = 'documents/sasha-ateeb';
      for (const directory of relativeParts.slice(0, -1)) {
        const key = `${parent}/${directory}`;
        ensure(key, { kind: 'container', title: cleanName(directory), parentLogicalKey: parent, project, fixedTitle: false });
        parent = key;
      }
      ensure(`note/${sourceKey}`, {
        kind: 'note', title: cleanName(relativeParts.at(-1)), parentLogicalKey: parent, project, sourceKey, fixedTitle: false,
        sourceSha256: note.sourceSha256, preparedBodySha256: note.preparedBodySha256, preparedBytes: note.preparedBytes, redactions: note.redactions,
      });
      continue;
    }

    const label = displayProject(project);
    if (relativeParts.length === 1) {
      ensure(`note/${sourceKey}`, {
        kind: 'note', title: `${cleanName(relativeParts[0])} - ${label}`, parentLogicalKey: 'root/projects', project, sourceKey, fixedTitle: true,
        sourceSha256: note.sourceSha256, preparedBodySha256: note.preparedBodySha256, preparedBytes: note.preparedBytes, redactions: note.redactions,
      });
      continue;
    }

    const category = relativeParts[0];
    let parent = `projects/${project}/${category}`;
    ensure(parent, { kind: 'category', title: `${cleanName(category)} - ${label}`, parentLogicalKey: 'root/projects', project, fixedTitle: true });
    for (const directory of relativeParts.slice(1, -1)) {
      const key = `${parent}/${directory}`;
      ensure(key, { kind: 'container', title: cleanName(directory), parentLogicalKey: parent, project, fixedTitle: false });
      parent = key;
    }
    ensure(`note/${sourceKey}`, {
      kind: 'note', title: cleanName(relativeParts.at(-1)), parentLogicalKey: parent, project, sourceKey, fixedTitle: false,
      sourceSha256: note.sourceSha256, preparedBodySha256: note.preparedBodySha256, preparedBytes: note.preparedBytes, redactions: note.redactions,
    });
  }

  const attachmentParents = new Map();
  for (const attachment of attachments.filter(item => item.status === 'include')) {
    const [project, ...relativeParts] = attachment.sourceKey.split('/');
    const directories = relativeParts.slice(0, -1);
    let parent;
    if (project === 'sasha-ateeb') {
      parent = 'documents/sasha-ateeb';
      for (const directory of directories) {
        const key = `${parent}/${directory}`;
        ensure(key, { kind: 'container', title: cleanName(directory), parentLogicalKey: parent, project, fixedTitle: false });
        parent = key;
      }
    } else {
      const category = directories[0];
      parent = `projects/${project}/${category}`;
      ensure(parent, { kind: 'category', title: `${cleanName(category)} - ${displayProject(project)}`, parentLogicalKey: 'root/projects', project, fixedTitle: true });
      for (const directory of directories.slice(1)) {
        const key = `${parent}/${directory}`;
        ensure(key, { kind: 'container', title: cleanName(directory), parentLogicalKey: parent, project, fixedTitle: false });
        parent = key;
      }
    }
    attachmentParents.set(attachment.sourceKey, parent);
  }

  const duplicates = items => {
    const grouped = new Map();
    for (const item of items) {
      if (!grouped.has(item.title)) grouped.set(item.title, []);
      grouped.get(item.title).push(item);
    }
    return [...grouped.entries()].filter(([, matches]) => matches.length > 1);
  };
  const collisionAudit = [];
  for (const [title, matches] of duplicates(records)) {
    const ordered = matches.sort((left, right) => left.logicalKey.localeCompare(right.logicalKey));
    const decisionSessionNotes = ordered.every(item => item.kind === 'note' && /\/(?:decisions|sessions)\//.test(item.sourceKey ?? ''));
    if (decisionSessionNotes) {
      ordered.slice(1).forEach(item => { item.title = `${title} - ${displayProject(item.project)}`; });
    } else {
      for (const item of ordered) {
        const parent = byKey.get(item.parentLogicalKey);
        const parentLabel = parent ? cleanName(parent.title.replace(/ - .*$/, '')) : 'item';
        item.title = `${title} - ${parentLabel}`;
      }
    }
    collisionAudit.push({ preferredTitle: title, logicalKeys: ordered.map(item => item.logicalKey), resolution: decisionSessionNotes ? 'qualify-all-but-first-by-project' : 'qualify-by-immediate-parent' });
  }
  for (const [title, matches] of duplicates(records)) {
    for (const item of matches) item.title = `${title} - ${displayProject(item.project ?? 'root')}`;
  }
  const unresolved = duplicates(records);
  if (unresolved.length) throw Error(`Unresolved final title collisions: ${unresolved.length}`);
  if (records.some(item => item.title.length > 255)) throw Error('A final title exceeds 255 characters');
  if (records.some(item => /\.md$/i.test(item.title) || /[()[\]]/.test(item.title))) throw Error('A final title contains a forbidden extension or bracket suffix');
  if (records.some(item => ['chezmoi', 'dotfiles'].includes(item.project))) throw Error('An excluded project leaked into the final layout');
  const keys = new Set(records.map(item => item.logicalKey));
  if (records.some(item => item.parentLogicalKey !== 'space/homepage' && !keys.has(item.parentLogicalKey))) throw Error('A final parent is unresolved');
  if (records.filter(item => item.kind === 'root').length !== 2) throw Error('Expected exactly Projects and Documents roots');
  if (records.some(item => item.kind === 'container' && item.parentLogicalKey === 'root/projects')) throw Error('Standalone project container detected under Projects');

  for (const attachment of attachments.filter(item => item.status === 'include')) {
    attachment.parentLogicalKey = attachmentParents.get(attachment.sourceKey) ?? null;
    if (!attachment.parentLogicalKey || !keys.has(attachment.parentLogicalKey)) throw Error(`Attachment parent unresolved for ${attachment.sourceKey}`);
  }

  const sourceProjects = [...new Set(markdown.map(item => item.project))].sort();
  const projectsWithIncludedContent = [...new Set(includedNotes.map(item => item.project))].sort();
  const emptyProjects = sourceProjects.filter(project => !markdown.some(item => item.project === project && item.status === 'include') && !attachments.some(item => item.sourceKey.startsWith(`${project}/`) && item.status === 'include'));
  const allHashes = records.filter(item => item.kind === 'note').every(item => /^[a-f0-9]{64}$/.test(item.sourceSha256) && /^[a-f0-9]{64}$/.test(item.preparedBodySha256));
  if (!allHashes) throw Error('Local note hash coverage is incomplete');

  records.sort((left, right) => left.logicalKey.localeCompare(right.logicalKey));
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    policy: {
      layout: 'clean-flat-project-indexed',
      roots: ['Projects', 'Documents'],
      projectsParent: 'space/homepage',
      documentsParent: 'space/homepage',
      standaloneProjectContainers: false,
      privateOnCreate: true,
      excludedProjects: [...excludedProjects].sort(),
      emptyProjectsExcluded: true,
      markdownBodiesPersisted: false,
      bodyPreparation: 'in-memory-redaction',
      includedAttachmentAllowlist: [...includedAttachmentKeys].sort(),
    },
    summary: {
      sourceMarkdown: markdownFiles.length,
      includedNotes: includedNotes.length,
      excludedNotes: markdown.length - includedNotes.length,
      sourceOtherFiles: otherFiles.length,
      includedAttachments: attachments.filter(item => item.status === 'include').length,
      excludedAttachments: attachments.filter(item => item.status === 'excluded').length,
      sourceProjects: sourceProjects.length,
      projectsWithIncludedContent: projectsWithIncludedContent.length,
      emptyOrExcludedProjects: emptyProjects.length,
      finalPages: records.length,
      finalNotes: records.filter(item => item.kind === 'note').length,
      finalSupportingPages: records.filter(item => item.kind !== 'note').length,
      collisionGroupsResolved: collisionAudit.length,
      unresolvedTitleCollisions: 0,
    },
    validation: {
      everyIncludedNoteHasSourceAndPreparedHash: true,
      allParentsResolvable: true,
      titlesUniqueSpaceWide: true,
      noMarkdownExtensionsInTitles: true,
      noBracketSuffixesInTitles: true,
      noStandaloneProjectContainers: true,
      excludedProjectsAbsent: true,
      projectsAndDocumentsAreHomepageChildren: true,
      sashaAteebIsDocumentsChild: true,
      sourceBodiesPersisted: false,
    },
    emptyOrExcludedProjects: emptyProjects,
    collisionAudit,
    pages: records,
    noteExclusions: markdown.filter(item => item.status === 'excluded').map(({ sourceKey, reason, unsafeReasons: reasons }) => ({ sourceKey, reason, ...(reasons ? { unsafeReasons: reasons } : {}) })),
    attachments,
  };
}

function comparable(value) {
  const copy = structuredClone(value);
  copy.generatedAt = '<ignored>';
  copy.checkedAt = '<ignored>';
  return stableJson(copy);
}

function writeOrCheck(file, value) {
  if (checkOnly) {
    if (!fs.existsSync(file)) throw Error(`Missing manifest for check: ${path.basename(file)}`);
    const existing = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (comparable(existing) !== comparable(value)) throw Error(`Manifest differs from current state: ${path.basename(file)}`);
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

try {
  await client.connect(new StreamableHttpTransport({
    url,
    headers: { Authorization: `Bearer ${auth.tokens.access_token}` },
    openGetStream: false,
  }));
  for (const query of ['getConfluenceSpace', 'listConfluenceContent', 'listConfluenceAttachments']) await discover(query, 5);
  const space = await call('executeRead', {
    name: 'getConfluenceSpace',
    cloudId,
    inputs: { spaceIdOrKey: spaceId },
  });
  if (String(space.id) !== spaceId || space.type !== 'personal' || !space.homepageId) throw Error('Unexpected destination space');

  const capability = await inspectDeletionCapability();
  const [recoveryManifest, localManifest] = await Promise.all([
    buildRecoveryManifest(space),
    Promise.resolve().then(buildLocalManifest),
  ]);
  writeOrCheck(capabilityFile, capability);
  writeOrCheck(recoveryManifestFile, recoveryManifest);
  writeOrCheck(localManifestFile, localManifest);

  console.log(JSON.stringify({
    mode: checkOnly ? 'check' : 'write',
    spaceId,
    remoteContentItems: recoveryManifest.summary.contentItems,
    remoteBodyHashes: recoveryManifest.summary.bodyHashes,
    remoteAttachments: recoveryManifest.summary.attachments,
    localIncludedNotes: localManifest.summary.includedNotes,
    localExcludedNotes: localManifest.summary.excludedNotes,
    localFinalPages: localManifest.summary.finalPages,
    unresolvedTitleCollisions: localManifest.summary.unresolvedTitleCollisions,
    permanentDeletionAvailable: capability.permanentDeletionAvailable,
    archiveSubstitutionUsed: false,
    destructiveFollowupBlocked: capability.destructiveFollowupBlocked,
  }));
} finally {
  await client.close();
}
