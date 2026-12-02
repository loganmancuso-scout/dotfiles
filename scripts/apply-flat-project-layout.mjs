#!/usr/bin/env node
// Purpose: apply the verified flat project-indexed Confluence manifest without changing bodies or privacy.
// Usage: node scripts/apply-flat-project-layout.mjs [max-operations]; use 0 for a read-only status check.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const pkg = '/opt/homebrew/Cellar/pi-coding-agent/1.5.2/libexec/lib/node_modules/@earendil-works/pi-coding-agent/node_modules/@earendil-works/pi-mcp/dist/index.js';
const { McpClient, StreamableHttpTransport } = await import(pkg);
const url = 'https://mcp.atlassian.com/v2/mcp';
const cloudId = 'scoutmotors.atlassian.net';
const spaceId = '612597834';
const rootId = '1939734579';
const manifestFile = path.resolve('tmp/pi-long-task/2026-12-01T20-25-00-639Z-6dfedb98/flat-layout-manifest.json');
const applyStateFile = path.resolve('tmp/pi-long-task/2026-12-01T20-25-00-639Z-6dfedb98/flat-layout-apply-state.json');
const maxOperations = Number(process.argv[2] ?? 40);
if (!Number.isInteger(maxOperations) || maxOperations < 0 || maxOperations > 100) {
  throw Error('max-operations must be an integer from 0 through 100');
}

const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
if (manifest.schemaVersion !== 1 || manifest.space?.spaceId !== spaceId || manifest.space?.projectsPageId !== rootId ||
    manifest.summary?.manifestPages !== 346 || !Object.values(manifest.dataLossAudit ?? {}).every(Boolean) ||
    manifest.collisionAudit?.targetTitleCollisions?.length || manifest.collisionAudit?.unrelatedSpaceCollisions?.length) {
  throw Error('Manifest is missing required verification or targets a different space');
}
const applyState = fs.existsSync(applyStateFile)
  ? JSON.parse(fs.readFileSync(applyStateFile, 'utf8'))
  : { schemaVersion: 1, manifestGeneratedAt: manifest.generatedAt, pages: {}, errors: {} };
if (applyState.schemaVersion !== 1 || applyState.manifestGeneratedAt !== manifest.generatedAt) {
  throw Error('Apply state belongs to a different manifest');
}
const save = () => fs.writeFileSync(applyStateFile, `${JSON.stringify(applyState, null, 2)}\n`);

const auth = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.pi/agent/mcp-auth.json')))[`mcp__jira|${url}`];
if (!auth?.tokens?.access_token || auth.tokensExpireAt < Date.now() + 120000) throw Error('MCP OAuth expired');
const client = new McpClient({ name: 'apply-flat-project-layout', version: '1.0', requestTimeoutMs: 20000 });

function unwrap(result) {
  let value = result.structuredContent ?? result.content?.find(item => item.type === 'text')?.text;
  for (let index = 0; index < 4 && typeof value === 'string'; index++) {
    try { value = JSON.parse(value); } catch { break; }
  }
  if (result.isError || value?.error) throw Error(`MCP error (${value?.statusCode ?? 'unknown status'})`);
  return value?.data ?? value;
}

const call = async (name, arguments_) => unwrap(await client.callTool(name, arguments_, { timeoutMs: 20000 }));
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const bodyDigest = body => ({
  exact: sha(body),
  semantic: sha(JSON.stringify({
    text: body.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim(),
    references: [...body.matchAll(/\b(href|src|data-(?:id|media-id|resource-id|extension-key|extension-type|collection|media-collection))="([^"]*)"/g)]
      .map(match => `${match[1]}=${match[2]}`).sort(),
  })),
});
const digestPreserved = (before, after) => before.exact === after.exact || before.semantic === after.semantic;
const cursorFrom = result => {
  if (result.nextCursor) return result.nextCursor;
  if (!result._links?.next) return undefined;
  return new URL(result._links.next, 'https://scoutmotors.atlassian.net').searchParams.get('cursor') ?? undefined;
};

async function listDescendants(contentId = rootId, depth = 10) {
  const pages = [];
  let cursor;
  do {
    const result = await call('executeRead', {
      name: 'getConfluenceContentDescendants',
      cloudId,
      inputs: { contentId, depth, limit: 250, ...(cursor ? { cursor } : {}) },
    });
    pages.push(...(result.results ?? []));
    cursor = cursorFrom(result);
    if (pages.length > 1000) throw Error('Unexpectedly large descendant inventory');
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

async function listAttachments(contentId) {
  const attachments = [];
  let cursor;
  do {
    const result = await call('executeRead', {
      name: 'listConfluenceAttachments',
      cloudId,
      inputs: { contentId, limit: 250, ...(cursor ? { cursor } : {}) },
    });
    attachments.push(...(result.results ?? []));
    cursor = cursorFrom(result);
  } while (cursor);
  return attachments;
}

function attachmentSignature(attachments) {
  return attachments.map(attachment => ({
    id: String(attachment.id),
    title: attachment.title,
    fileSize: attachment.fileSize ?? null,
    mediaType: attachment.mediaType ?? null,
  })).sort((left, right) => left.id.localeCompare(right.id));
}

async function readContent(contentId, draft = false) {
  return call('getConfluenceContent', {
    cloudId,
    content_id: contentId,
    detail: 'full',
    content_format: 'html',
    ...(draft ? { draft: true } : {}),
  });
}

async function readRestriction(contentId) {
  return call('executeRead', {
    name: 'getConfluenceContentRestrictionState',
    cloudId,
    inputs: { contentId },
  });
}

async function readParentId(contentId) {
  const result = await call('executeRead', {
    name: 'getConfluenceContentAncestors',
    cloudId,
    inputs: { contentId, limit: 50 },
  });
  const ancestors = result.results ?? [];
  return ancestors.length ? String(ancestors.at(-1).id) : null;
}

async function readPageSnapshot(page, includeAttachments) {
  const [published, draft, restriction, attachments] = await Promise.all([
    readContent(page.id),
    readContent(page.id, true),
    readRestriction(page.id),
    includeAttachments ? listAttachments(page.id) : Promise.resolve([]),
  ]);
  if (String(published.id) !== page.id || String(draft.id) !== page.id || published.spaceId !== spaceId ||
      draft.spaceId !== spaceId || typeof published.body?.value !== 'string' || typeof draft.body?.value !== 'string') {
    throw Error('Page snapshot mismatch');
  }
  if (published.title !== draft.title) throw Error('Published and draft titles differ');
  if (restriction.state !== 'VIEW_RESTRICTED') throw Error('Page is not view-restricted');
  return {
    published,
    draft,
    restriction: restriction.state,
    publishedDigest: bodyDigest(published.body.value),
    draftDigest: bodyDigest(draft.body.value),
    attachments: attachmentSignature(attachments),
  };
}

function recordFailure(page, error) {
  const known = [
    'Page snapshot mismatch',
    'Published and draft titles differ',
    'Page is not view-restricted',
    'Body changed during title/parent update',
    'Privacy changed during title/parent update',
    'Attachments changed during title/parent update',
    'Saved title failed readback',
    'Saved parent failed readback',
    'Checkpoint body no longer matches',
    'Unexpected live title or parent',
    'Archive target still has children',
    'Archive target is not an unchanged migration placeholder',
    'Archive target owns attachments',
    'Archive target is not view-restricted',
    'Archive failed readback',
  ];
  const reason = error.message === 'MCP error (429)'
    ? 'rate_limited'
    : known.includes(error.message) || /^Title update rejected: (?:validation_failed|snapshot_stale)$/.test(error.message)
      ? error.message
      : 'verification_or_request_failed';
  applyState.errors[page.id] = { sourceKey: page.sourceKey, reason, at: new Date().toISOString() };
  save();
  console.error(JSON.stringify({ failedId: page.id, reason }));
  return reason;
}

async function applyPage(page, live) {
  const includeAttachments = page.attachmentNames.length > 0;
  const before = await readPageSnapshot(page, includeAttachments);
  if (![page.oldTitle, page.desiredTitle].includes(before.published.title) ||
      ![page.oldParentId, page.desiredParentId].includes(String(live.parentId))) {
    throw Error('Unexpected live title or parent');
  }
  const checkpoint = applyState.pages[page.id];
  if (checkpoint?.baselinePublished &&
      (!digestPreserved(checkpoint.baselinePublished, before.publishedDigest) ||
       !digestPreserved(checkpoint.baselineDraft, before.draftDigest))) {
    throw Error('Checkpoint body no longer matches');
  }
  const baseline = checkpoint?.baselinePublished ? checkpoint : {
    baselinePublished: before.publishedDigest,
    baselineDraft: before.draftDigest,
    baselineRestriction: before.restriction,
    baselineAttachments: before.attachments,
  };
  applyState.pages[page.id] = {
    ...baseline,
    sourceKey: page.sourceKey,
    status: 'applying',
    observedTitle: before.published.title,
    observedParentId: String(live.parentId),
    checkpointedAt: new Date().toISOString(),
  };
  delete applyState.errors[page.id];
  save();

  if (before.published.title !== page.desiredTitle) {
    const result = await call('updateConfluenceContent', {
      cloudId,
      contentId: page.id,
      title: page.desiredTitle,
      snapshotToken: before.draft.snapshotToken,
      minorEdit: true,
    });
    if (result.ok !== true) throw Error(`Title update rejected: ${result.reason ?? 'unknown'}`);
  }
  if (String(live.parentId) !== page.desiredParentId) {
    await call('executeWrite', {
      name: 'moveConfluenceContent',
      cloudId,
      inputs: { id: page.id, position: 'append', targetId: page.desiredParentId },
    });
  }

  const [after, savedParentId] = await Promise.all([
    readPageSnapshot(page, includeAttachments),
    String(live.parentId) === page.desiredParentId ? Promise.resolve(String(live.parentId)) : readParentId(page.id),
  ]);
  if (after.published.title !== page.desiredTitle || after.draft.title !== page.desiredTitle) {
    throw Error('Saved title failed readback');
  }
  if (savedParentId !== page.desiredParentId) throw Error('Saved parent failed readback');
  if (!digestPreserved(baseline.baselinePublished, after.publishedDigest) ||
      !digestPreserved(baseline.baselineDraft, after.draftDigest)) {
    throw Error('Body changed during title/parent update');
  }
  if (after.restriction !== baseline.baselineRestriction) throw Error('Privacy changed during title/parent update');
  if (JSON.stringify(after.attachments) !== JSON.stringify(baseline.baselineAttachments)) {
    throw Error('Attachments changed during title/parent update');
  }
  applyState.pages[page.id] = {
    ...baseline,
    sourceKey: page.sourceKey,
    status: 'verified',
    desiredTitle: page.desiredTitle,
    desiredParentId: page.desiredParentId,
    verifiedPublished: after.publishedDigest,
    verifiedDraft: after.draftDigest,
    verifiedAt: new Date().toISOString(),
  };
  delete applyState.errors[page.id];
  save();
}

async function archiveContainer(page) {
  const children = await listDescendants(page.id, 1);
  if (children.length) throw Error('Archive target still has children');
  const before = await readPageSnapshot(page, true);
  const text = before.published.body.value.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
  const draftText = before.draft.body.value.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
  const expected = `Project notes for ${page.sourceKey}.`;
  if (text !== expected || draftText !== expected) throw Error('Archive target is not an unchanged migration placeholder');
  if (before.attachments.length) throw Error('Archive target owns attachments');
  if (before.restriction !== 'VIEW_RESTRICTED') throw Error('Archive target is not view-restricted');
  applyState.pages[page.id] = {
    sourceKey: page.sourceKey,
    status: 'archiving',
    baselinePublished: before.publishedDigest,
    baselineDraft: before.draftDigest,
    baselineRestriction: before.restriction,
    baselineAttachments: before.attachments,
    checkpointedAt: new Date().toISOString(),
  };
  delete applyState.errors[page.id];
  save();

  await call('executeWrite', {
    name: 'archiveConfluenceContent',
    cloudId,
    inputs: { contentId: page.id },
  });
  const archived = await listSpacePages('archived');
  const readback = archived.find(candidate => String(candidate.id) === page.id);
  if (!readback || readback.title !== page.oldTitle || readback.status !== 'archived') throw Error('Archive failed readback');
  applyState.pages[page.id] = {
    ...applyState.pages[page.id],
    status: 'archived',
    archivedAt: new Date().toISOString(),
  };
  delete applyState.errors[page.id];
  save();
}

function pageOrder(left, right) {
  const priority = page => page.sourceKey === 'Downloads' ? -2 : page.sourceKey === 'sasha-ateeb' ? -1 : page.sourceKey.split(' / ').length;
  return priority(left) - priority(right) || left.sourceKey.localeCompare(right.sourceKey);
}

try {
  await client.connect(new StreamableHttpTransport({
    url,
    headers: { Authorization: `Bearer ${auth.tokens.access_token}` },
    openGetStream: false,
  }));
  for (const query of [
    'getConfluenceSpace',
    'getContentFormatGuide',
    'moveConfluenceContent',
    'archiveConfluenceContent',
    'getConfluenceContentDescendants',
    'getConfluenceContentAncestors',
    'getConfluenceContentRestrictionState',
    'listConfluenceAttachments',
    'listConfluenceContent',
  ]) await call('discover', { query, limit: 1 });
  const space = await call('executeRead', {
    name: 'getConfluenceSpace',
    cloudId,
    inputs: { spaceIdOrKey: spaceId },
  });
  if (String(space.id) !== spaceId || space.type !== 'personal') throw Error('Unexpected destination space');
  for (const inputs of [
    { toolName: 'updateConfluencePage' },
    { toolName: 'updateConfluencePage', reference: 'page-html/v1/embeddings' },
  ]) await call('executeRead', { name: 'getContentFormatGuide', inputs });

  const [descendants, currentSpacePages, archivedSpacePages] = await Promise.all([
    listDescendants(),
    listSpacePages('current'),
    listSpacePages('archived'),
  ]);
  const liveById = new Map(descendants.map(page => [String(page.id), page]));
  const currentById = new Map(currentSpacePages.map(page => [String(page.id), page]));
  const archivedById = new Map(archivedSpacePages.map(page => [String(page.id), page]));
  if (liveById.size !== descendants.length || currentById.size !== currentSpacePages.length || archivedById.size !== archivedSpacePages.length) {
    throw Error('Duplicate content ID in live inventory');
  }
  if (descendants.some(page => ['chezmoi', 'dotfiles'].includes(page.title))) throw Error('Deleted project was recreated');

  const manifestIds = new Set(manifest.pages.map(page => page.id));
  const unexpectedDescendants = descendants.filter(page => !manifestIds.has(String(page.id)));
  if (unexpectedDescendants.length) throw Error(`Projects contains ${unexpectedDescendants.length} untracked pages`);
  const activePages = manifest.pages.filter(page => page.operation === 'retain').sort(pageOrder);
  const archivePages = manifest.pages.filter(page => page.operation === 'archive').sort(pageOrder);
  for (const page of activePages) {
    const live = liveById.get(page.id);
    if (!live || ![page.oldTitle, page.desiredTitle].includes(live.title) ||
        ![page.oldParentId, page.desiredParentId].includes(String(live.parentId))) {
      throw Error(`Unexpected live state for active page ${page.id}`);
    }
  }
  for (const page of archivePages) {
    const isCurrent = currentById.has(page.id);
    const isArchived = archivedById.has(page.id);
    if (isCurrent === isArchived) throw Error(`Archive target has unexpected status ${page.id}`);
  }

  const allSpaceByTitle = new Map();
  for (const page of [...currentSpacePages, ...archivedSpacePages]) {
    if (!allSpaceByTitle.has(page.title)) allSpaceByTitle.set(page.title, []);
    allSpaceByTitle.get(page.title).push({ id: String(page.id), status: page.status });
  }
  for (const page of activePages) {
    for (const occupant of allSpaceByTitle.get(page.desiredTitle) ?? []) {
      if (occupant.id !== page.id) throw Error(`Target title is occupied by another ${occupant.status} page`);
    }
  }

  const activeWorkPages = () => activePages.filter(page => {
    const live = liveById.get(page.id);
    const mismatch = live.title !== page.desiredTitle || String(live.parentId) !== page.desiredParentId;
    const pendingReadback = applyState.pages[page.id]?.status === 'applying' || Boolean(applyState.errors[page.id]);
    return mismatch || pendingReadback;
  });
  let remainingActive = activeWorkPages();
  if (maxOperations === 0) {
    console.log(JSON.stringify({
      mode: 'check',
      activePages: activePages.length,
      activeRemaining: remainingActive.length,
      archiveRemaining: archivePages.filter(page => !archivedById.has(page.id)).length,
      verifiedStatePages: Object.values(applyState.pages).filter(page => page.status === 'verified').length,
      archivedStatePages: Object.values(applyState.pages).filter(page => page.status === 'archived').length,
      failures: Object.keys(applyState.errors).length,
    }));
  } else {
    let changed = 0;
    let archived = 0;
    let failures = 0;
    for (const page of remainingActive.slice(0, maxOperations)) {
      try {
        await applyPage(page, liveById.get(page.id));
        liveById.get(page.id).title = page.desiredTitle;
        liveById.get(page.id).parentId = page.desiredParentId;
        changed++;
      } catch (error) {
        failures++;
        if (recordFailure(page, error) === 'rate_limited') break;
      }
    }
    remainingActive = activeWorkPages();
    if (!remainingActive.length && failures === 0) {
      const capacity = maxOperations - changed;
      for (const page of archivePages.filter(candidate => !archivedById.has(candidate.id)).slice(0, capacity)) {
        try {
          await archiveContainer(page);
          archivedById.set(page.id, { id: page.id, title: page.oldTitle, status: 'archived' });
          archived++;
        } catch (error) {
          failures++;
          if (recordFailure(page, error) === 'rate_limited') break;
        }
      }
    }
    const archiveRemaining = archivePages.filter(page => !archivedById.has(page.id)).length;
    console.log(JSON.stringify({
      mode: 'apply',
      changed,
      archived,
      failures,
      activeRemaining: remainingActive.length,
      archiveRemaining,
      verifiedStatePages: Object.values(applyState.pages).filter(page => page.status === 'verified').length,
      archivedStatePages: Object.values(applyState.pages).filter(page => page.status === 'archived').length,
    }));
    if (failures) process.exitCode = 1;
  }
} finally {
  await client.close();
}
