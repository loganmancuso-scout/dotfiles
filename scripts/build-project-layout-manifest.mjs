#!/usr/bin/env node
// Purpose: build and verify the read-only Confluence transformation manifest for the flat project-indexed layout.
// Usage: node scripts/build-project-layout-manifest.mjs --write; omit --write to verify without replacing the manifest.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const pkg = '/opt/homebrew/Cellar/pi-coding-agent/1.5.2/libexec/lib/node_modules/@earendil-works/pi-coding-agent/node_modules/@earendil-works/pi-mcp/dist/index.js';
const { McpClient, StreamableHttpTransport } = await import(pkg);
const url = 'https://mcp.atlassian.com/v2/mcp';
const cloudId = 'scoutmotors.atlassian.net';
const spaceId = '612597834';
const rootId = '1939734579';
const stateFile = path.resolve('tmp/pi-long-task/2026-12-01T15-28-22-938Z-b19dd9a3/migration-state.json');
const manifestFile = path.resolve('tmp/pi-long-task/2026-12-01T20-25-00-639Z-6dfedb98/flat-layout-manifest.json');
const writeManifest = process.argv.slice(2).includes('--write');
if (process.argv.slice(2).some(argument => argument !== '--write')) throw Error('Usage: build-project-layout-manifest.mjs [--write]');

const expectedArchivedProjects = new Map([
  ['itplt-terraform-nutanix', '1939800280'],
  ['nutanix-nkp', '1938915663'],
  ['ollama', '1939505637'],
  ['pe-observability-platform', '1939997051'],
]);
const expectedLeafCollisionTitle = 'SCRATCH-2025-06-plant-shops-split';
const qualifiedLeafKey = 'pe-terraform-network-infra / sessions / SCRATCH-2025-06-plant-shops-split.md';
const documentsSourceKey = 'Downloads';
const documentsId = '1940029445';
const sashaSourceKey = 'sasha-ateeb';
const sashaId = '1938588137';

const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
const auth = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.pi/agent/mcp-auth.json')))[`mcp__jira|${url}`];
if (!auth?.tokens?.access_token || auth.tokensExpireAt < Date.now() + 120000) throw Error('MCP OAuth expired');
const client = new McpClient({ name: 'flat-layout-manifest', version: '1.0', requestTimeoutMs: 20000 });

function unwrap(result) {
  let value = result.structuredContent ?? result.content?.find(item => item.type === 'text')?.text;
  for (let index = 0; index < 4 && typeof value === 'string'; index++) {
    try { value = JSON.parse(value); } catch { break; }
  }
  if (result.isError || value?.error) throw Error(`MCP error (${value?.statusCode ?? 'unknown status'})`);
  return value?.data ?? value;
}

const call = async (name, arguments_) => unwrap(await client.callTool(name, arguments_, { timeoutMs: 20000 }));
const segments = key => key.split(' / ');
const parentKey = key => key.includes(' / ') ? key.slice(0, key.lastIndexOf(' / ')) : null;
const cleanName = name => name.replace(/\.md$/i, '');
const projectLabel = project => project === documentsSourceKey ? 'Documents' : project;
const isDecisionOrSessionLeaf = key => {
  const parts = segments(key);
  return parts.length === 3 && ['decisions', 'sessions'].includes(parts[1]);
};
const cursorFrom = result => {
  if (result.nextCursor) return result.nextCursor;
  if (!result._links?.next) return undefined;
  return new URL(result._links.next, 'https://scoutmotors.atlassian.net').searchParams.get('cursor') ?? undefined;
};

async function listDescendants() {
  const pages = [];
  let cursor;
  do {
    const result = await call('executeRead', {
      name: 'getConfluenceContentDescendants',
      cloudId,
      inputs: { contentId: rootId, depth: 10, limit: 250, ...(cursor ? { cursor } : {}) },
    });
    pages.push(...(result.results ?? []));
    cursor = cursorFrom(result);
    if (pages.length > 1000) throw Error('Unexpectedly large Projects hierarchy');
  } while (cursor);
  return pages;
}

async function listSpacePages(status) {
  const pages = [];
  let cursor;
  do {
    const result = await call('executeRead', {
      name: 'listConfluenceContent',
      cloudId,
      inputs: { type: 'page', spaceId, status, limit: 250, ...(cursor ? { cursor } : {}) },
    });
    pages.push(...(result.results ?? []));
    cursor = cursorFrom(result);
    if (pages.length > 2000) throw Error(`Unexpectedly large ${status} space inventory`);
  } while (cursor);
  return pages;
}

async function mapConcurrent(items, concurrency, callback) {
  const results = new Array(items.length);
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      results[index] = await callback(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

async function verifyArchiveCandidates(targets) {
  const candidates = targets.filter(target => target.operation === 'archive');
  await mapConcurrent(candidates, 6, async target => {
    const content = await call('getConfluenceContent', {
      cloudId,
      content_id: String(target.source.id),
      detail: 'full',
      content_format: 'html',
    });
    const text = content.body?.value?.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    if (String(content.id) !== String(target.source.id) || content.spaceId !== spaceId ||
        content.title !== target.source.title || text !== `Project notes for ${target.sourceKey}.`) {
      throw Error(`Archive target is not an unchanged migration placeholder: ${target.sourceKey}`);
    }
    let cursor;
    let attachmentCount = 0;
    do {
      const result = await call('executeRead', {
        name: 'listConfluenceAttachments',
        cloudId,
        inputs: { contentId: String(target.source.id), limit: 250, ...(cursor ? { cursor } : {}) },
      });
      attachmentCount += (result.results ?? []).length;
      cursor = cursorFrom(result);
    } while (cursor);
    if (attachmentCount) throw Error(`Archive target owns attachments: ${target.sourceKey}`);
  });
  return candidates.length;
}

function duplicateGroups(records, titleFor) {
  const byTitle = new Map();
  for (const record of records) {
    const title = titleFor(record);
    if (!byTitle.has(title)) byTitle.set(title, []);
    byTitle.get(title).push(record);
  }
  return [...byTitle.entries()].filter(([, matches]) => matches.length > 1);
}

function buildTargets(retained) {
  const targets = retained.map(([sourceKey, source]) => {
    const parts = segments(sourceKey);
    const project = parts[0];
    const displayProject = projectLabel(project);
    const name = cleanName(parts.at(-1));
    if (parts.length === 1) {
      if (sourceKey === documentsSourceKey) {
        return { sourceKey, source, operation: 'retain', desiredTitle: 'Documents', desiredParentId: rootId };
      }
      if (sourceKey === sashaSourceKey) {
        return { sourceKey, source, operation: 'retain', desiredTitle: sashaSourceKey, desiredParentId: documentsId };
      }
      return { sourceKey, source, operation: 'archive', desiredTitle: source.title, desiredParentId: rootId };
    }
    if (project === sashaSourceKey) {
      return { sourceKey, source, operation: 'retain', desiredTitle: name, desiredParentId: sashaId };
    }
    if (parts.length === 2) {
      return { sourceKey, source, operation: 'retain', desiredTitle: `${name} - ${displayProject}`, desiredParentId: rootId };
    }
    const desiredParent = state.pages[parentKey(sourceKey)];
    if (!desiredParent?.id) throw Error(`Missing retained parent for ${sourceKey}`);
    let desiredTitle = name;
    if (sourceKey === qualifiedLeafKey) desiredTitle = `${name} - pe-terraform-network-infra`;
    return { sourceKey, source, operation: 'retain', desiredTitle, desiredParentId: String(desiredParent.id) };
  });

  const active = targets.filter(target => target.operation === 'retain');
  let collisions = duplicateGroups(active, target => target.desiredTitle);
  for (const [, matches] of collisions) {
    if (matches.some(match => isDecisionOrSessionLeaf(match.sourceKey))) {
      throw Error('Unexpected decision/session collision after approved disambiguation');
    }
    for (const match of matches) {
      const immediateParent = cleanName(segments(match.sourceKey).at(-2));
      match.desiredTitle = `${cleanName(segments(match.sourceKey).at(-1))} - ${immediateParent}`;
    }
  }
  collisions = duplicateGroups(active, target => target.desiredTitle);
  for (const [, matches] of collisions) {
    if (matches.some(match => isDecisionOrSessionLeaf(match.sourceKey))) throw Error('Unexpected decision/session collision');
    for (const match of matches) {
      const parts = segments(match.sourceKey);
      match.desiredTitle = `${match.desiredTitle} - ${projectLabel(parts[0])}`;
    }
  }
  collisions = duplicateGroups(active, target => target.desiredTitle);
  if (collisions.length) throw Error(`Unresolved internal target title collisions: ${collisions.length}`);
  if (active.some(target => target.desiredTitle.length > 255)) throw Error('A desired title exceeds 255 characters');
  return targets;
}

function assertManifestCoverage(retained, targets, descendants, archivedPages) {
  if (retained.length !== 346) throw Error(`Expected 346 retained records, found ${retained.length}`);
  const retainedIds = new Set(retained.map(([, page]) => String(page.id)));
  if (retainedIds.size !== retained.length) throw Error('Duplicate retained page ID');
  if (targets.length !== retained.length || new Set(targets.map(target => String(target.source.id))).size !== retained.length) {
    throw Error('Manifest does not map every retained page exactly once');
  }
  const liveById = new Map(descendants.map(page => [String(page.id), page]));
  if (liveById.size !== descendants.length) throw Error('Duplicate live Projects descendant ID');
  const missing = [...retainedIds].filter(id => !liveById.has(id));
  const extras = descendants.filter(page => !retainedIds.has(String(page.id)));
  if (missing.length || extras.length) throw Error(`Projects inventory mismatch: ${missing.length} missing, ${extras.length} untracked`);
  for (const [sourceKey, source] of retained) {
    const live = liveById.get(String(source.id));
    if (live.title !== source.title || String(live.parentId) !== String(source.parentId) || live.status !== 'current') {
      throw Error(`Live/state mismatch for retained page ${sourceKey}`);
    }
  }
  const activeTargets = targets.filter(target => target.operation === 'retain');
  const activeIds = new Set(activeTargets.map(target => String(target.source.id)));
  for (const target of activeTargets) {
    if (target.desiredParentId !== rootId && !activeIds.has(String(target.desiredParentId))) {
      throw Error(`Desired parent is not retained for ${target.sourceKey}`);
    }
  }
  const archivedTargets = targets.filter(target => target.operation === 'archive');
  if (archivedTargets.length !== 24 || archivedTargets.some(target => target.source.kind !== 'container' || segments(target.sourceKey).length !== 1)) {
    throw Error('Only the 24 standalone project containers may be archived');
  }
  if (targets.some(target => target.operation === 'archive' && Object.values(state.attachments).some(attachment => attachment.status === 'uploaded' && String(attachment.contentId) === String(target.source.id)))) {
    throw Error('An archive target owns an uploaded attachment');
  }
  for (const target of archivedTargets) {
    if (activeTargets.some(child => parentKey(child.sourceKey) === target.sourceKey && String(child.desiredParentId) === String(target.source.id))) {
      throw Error(`A child would remain under archive target ${target.sourceKey}`);
    }
  }
  const activeNotes = activeTargets.filter(target => target.source.kind === 'note');
  if (activeNotes.length !== 251 || activeNotes.some(target => !target.source.hash)) throw Error('Retained note/hash coverage mismatch');
  const uploadedAttachments = Object.entries(state.attachments).filter(([, attachment]) => attachment.status === 'uploaded');
  if (uploadedAttachments.length !== 2 || uploadedAttachments.some(([, attachment]) => !activeIds.has(String(attachment.contentId)))) {
    throw Error('Uploaded attachment coverage mismatch');
  }
  const archivedById = new Map(archivedPages.map(page => [String(page.id), page]));
  for (const [sourceKey, id] of expectedArchivedProjects) {
    if (!state.pages[sourceKey]?.archived || !archivedById.has(id)) throw Error(`Archived project not preserved: ${sourceKey}`);
  }
}

try {
  await client.connect(new StreamableHttpTransport({
    url,
    headers: { Authorization: `Bearer ${auth.tokens.access_token}` },
    openGetStream: false,
  }));
  for (const query of ['getConfluenceSpace', 'getConfluenceContentDescendants', 'listConfluenceContent', 'listConfluenceAttachments']) {
    await call('discover', { query, limit: 1 });
  }
  const space = await call('executeRead', { name: 'getConfluenceSpace', cloudId, inputs: { spaceIdOrKey: spaceId } });
  if (String(space.id) !== spaceId || space.type !== 'personal') throw Error('Unexpected destination space');

  const [descendants, currentSpacePages, archivedSpacePages] = await Promise.all([
    listDescendants(),
    listSpacePages('current'),
    listSpacePages('archived'),
  ]);
  const retained = Object.entries(state.pages)
    .filter(([, page]) => page.title && page.parentId && !page.archived)
    .sort(([left], [right]) => left.localeCompare(right));
  if (retained.some(([key]) => ['chezmoi', 'dotfiles'].includes(segments(key)[0]))) throw Error('Deleted chezmoi/dotfiles project is retained');
  const targets = buildTargets(retained);
  assertManifestCoverage(retained, targets, descendants, archivedSpacePages);
  const verifiedArchivePlaceholders = await verifyArchiveCandidates(targets);

  const decisionSessionLeaves = targets.filter(target => target.operation === 'retain' && isDecisionOrSessionLeaf(target.sourceKey));
  const sourceLeafCollisions = duplicateGroups(decisionSessionLeaves, target => cleanName(segments(target.sourceKey).at(-1)));
  if (sourceLeafCollisions.length !== 1 || sourceLeafCollisions[0][0] !== expectedLeafCollisionTitle || sourceLeafCollisions[0][1].length !== 2) {
    throw Error('Decision/session source collision inventory differs from the approved single collision');
  }
  for (const target of decisionSessionLeaves) {
    const clean = cleanName(segments(target.sourceKey).at(-1));
    const expected = target.sourceKey === qualifiedLeafKey ? `${clean} - pe-terraform-network-infra` : clean;
    if (target.desiredTitle !== expected) throw Error(`Unexpected decision/session qualifier for ${target.sourceKey}`);
  }

  const sourceIds = new Set(targets.map(target => String(target.source.id)));
  const currentByTitle = new Map();
  for (const page of currentSpacePages) {
    if (!currentByTitle.has(page.title)) currentByTitle.set(page.title, []);
    currentByTitle.get(page.title).push(String(page.id));
  }
  const currentDuplicateTitles = [...currentByTitle.entries()].filter(([, ids]) => ids.length > 1);
  if (currentDuplicateTitles.length) throw Error(`Current space contains duplicate titles: ${currentDuplicateTitles.length}`);
  const allSpaceByTitle = new Map();
  for (const page of [...currentSpacePages, ...archivedSpacePages]) {
    if (!allSpaceByTitle.has(page.title)) allSpaceByTitle.set(page.title, []);
    allSpaceByTitle.get(page.title).push({ id: String(page.id), status: page.status });
  }
  const externalCollisions = [];
  const transitionDependencies = [];
  for (const target of targets.filter(item => item.operation === 'retain')) {
    for (const occupant of allSpaceByTitle.get(target.desiredTitle) ?? []) {
      if (occupant.id === String(target.source.id)) continue;
      const collision = {
        title: target.desiredTitle,
        targetId: String(target.source.id),
        occupantId: occupant.id,
        occupantStatus: occupant.status,
      };
      if (occupant.status === 'current' && sourceIds.has(occupant.id)) transitionDependencies.push(collision);
      else externalCollisions.push(collision);
    }
  }
  if (externalCollisions.length) throw Error(`Desired titles collide with ${externalCollisions.length} unrelated current or archived space pages`);

  const nestedLeafSourceCollisions = duplicateGroups(
    targets.filter(target => target.operation === 'retain' && segments(target.sourceKey).length >= 3 && !isDecisionOrSessionLeaf(target.sourceKey)),
    target => cleanName(segments(target.sourceKey).at(-1)),
  );
  const archivedTargets = targets.filter(target => target.operation === 'archive');
  const activeTargets = targets.filter(target => target.operation === 'retain');
  const uploadedByContentId = new Map();
  for (const [attachmentKey, attachment] of Object.entries(state.attachments)) {
    if (attachment.status !== 'uploaded') continue;
    const id = String(attachment.contentId);
    if (!uploadedByContentId.has(id)) uploadedByContentId.set(id, []);
    uploadedByContentId.get(id).push(path.basename(attachmentKey));
  }
  const manifest = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    space: { cloudId, spaceId, type: space.type, projectsPageId: rootId },
    policy: {
      layout: 'flat-project-indexed',
      documentsPageId: documentsId,
      sashaPageId: sashaId,
      onlyQualifiedDecisionOrSessionLeaf: {
        sourceKey: qualifiedLeafKey,
        desiredTitle: `${expectedLeafCollisionTitle} - pe-terraform-network-infra`,
      },
      excludedProjectPrefixes: ['chezmoi', 'dotfiles'],
      preservedArchivedEmptyProjects: [...expectedArchivedProjects.entries()].map(([sourceKey, id]) => ({ sourceKey, id })),
    },
    summary: {
      retainedSourcePages: retained.length,
      manifestPages: targets.length,
      activeAfterMigration: activeTargets.length,
      archiveAfterRelocation: archivedTargets.length,
      retainedNotes: activeTargets.filter(target => target.source.kind === 'note').length,
      retainedContainers: activeTargets.filter(target => target.source.kind === 'container').length,
      currentProjectsDescendants: descendants.length,
      currentSpacePages: currentSpacePages.length,
      archivedSpacePages: archivedSpacePages.length,
      uploadedAttachmentsPreserved: [...uploadedByContentId.values()].flat().length,
      verifiedMigrationPlaceholdersToArchive: verifiedArchivePlaceholders,
    },
    collisionAudit: {
      decisionSessionSourceCollisions: sourceLeafCollisions.map(([title, matches]) => ({
        cleanTitle: title,
        sourceKeys: matches.map(match => match.sourceKey).sort(),
      })),
      resolvedNestedLeafCollisions: nestedLeafSourceCollisions.map(([title, matches]) => ({
        cleanTitle: title,
        pages: matches.map(match => ({ sourceKey: match.sourceKey, desiredTitle: match.desiredTitle }))
          .sort((left, right) => left.sourceKey.localeCompare(right.sourceKey)),
      })),
      targetTitleCollisions: [],
      unrelatedSpaceCollisions: externalCollisions,
      transitionDependencies,
    },
    dataLossAudit: {
      sourceIdsUnique: true,
      everySourceIdMappedOnce: true,
      all251NotesRetained: true,
      allSourceHashesRecorded: true,
      uploadedAttachmentParentsRetained: true,
      desiredParentsResolvable: true,
      liveStateMatchesAll346Pages: true,
      projectsTreeHasNoUntrackedPages: true,
      archivedEmptyProjectsRemainArchived: true,
      onlyUnchangedEmptyMigrationContainersMarkedForArchive: verifiedArchivePlaceholders === archivedTargets.length,
    },
    pages: targets.map(target => {
      const live = descendants.find(page => String(page.id) === String(target.source.id));
      const attachmentNames = (uploadedByContentId.get(String(target.source.id)) ?? []).sort();
      return {
        id: String(target.source.id),
        sourceKey: target.sourceKey,
        kind: target.source.kind,
        sourceHash: target.source.hash ?? null,
        oldTitle: live.title,
        oldParentId: String(live.parentId),
        desiredTitle: target.desiredTitle,
        desiredParentId: target.desiredParentId,
        desiredStatus: target.operation === 'archive' ? 'archived' : 'current',
        operation: target.operation,
        titleChange: live.title !== target.desiredTitle,
        parentChange: String(live.parentId) !== String(target.desiredParentId),
        archiveOnlyAfterChildRelocation: target.operation === 'archive',
        attachmentNames,
      };
    }),
  };

  if (writeManifest) {
    fs.mkdirSync(path.dirname(manifestFile), { recursive: true });
    fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  } else if (fs.existsSync(manifestFile)) {
    const existing = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    const comparable = value => JSON.stringify({ ...value, generatedAt: '<ignored>' });
    if (comparable(existing) !== comparable(manifest)) throw Error('Existing manifest differs from current verified inventory');
  }
  console.log(JSON.stringify({
    mode: writeManifest ? 'write' : 'check',
    manifest: path.relative(process.cwd(), manifestFile),
    retained: retained.length,
    active: activeTargets.length,
    archiveAfterRelocation: archivedTargets.length,
    decisionSessionCollisions: sourceLeafCollisions.length,
    externalSpaceCollisions: externalCollisions.length,
    transitionDependencies: transitionDependencies.length,
    dataLossChecks: Object.values(manifest.dataLossAudit).every(Boolean) ? 'passed' : 'failed',
  }));
} finally {
  await client.close();
}
