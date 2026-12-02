#!/usr/bin/env node
// Purpose: verify every page and invariant in the final flat private Confluence project layout.
// Usage: node scripts/verify-project-migration.mjs [--write-state]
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
const migrationStateFile = path.resolve('tmp/pi-long-task/2026-12-01T15-28-22-938Z-b19dd9a3/migration-state.json');
const sourceRoot = path.join(os.homedir(), 'Documents/Notes/knowledge-base/projects');
const arguments_ = process.argv.slice(2);
const writeState = arguments_[0] === '--write-state';
const maxPages = Number(arguments_[writeState ? 1 : 0] ?? 346);
if ((!writeState && arguments_[0]?.startsWith('--')) || arguments_.length > (writeState ? 2 : 1) ||
    !Number.isInteger(maxPages) || maxPages < 1 || maxPages > 346) {
  throw Error('Usage: verify-project-migration.mjs [--write-state] [max-pages]');
}

const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
const applyState = JSON.parse(fs.readFileSync(applyStateFile, 'utf8'));
const migrationState = JSON.parse(fs.readFileSync(migrationStateFile, 'utf8'));
if (manifest.schemaVersion !== 1 || applyState.schemaVersion !== 1 ||
    applyState.manifestGeneratedAt !== manifest.generatedAt || manifest.space?.spaceId !== spaceId ||
    manifest.space?.projectsPageId !== rootId) {
  throw Error('Migration files are inconsistent or target a different space');
}
if (Object.keys(applyState.errors ?? {}).length) throw Error('Apply state contains unresolved errors');
const saveState = () => fs.writeFileSync(applyStateFile, `${JSON.stringify(applyState, null, 2)}\n`);
if (writeState) {
  const progress = applyState.finalVerificationProgress;
  if (progress && (progress.schemaVersion !== 1 || progress.manifestGeneratedAt !== manifest.generatedAt)) {
    throw Error('Final verification progress belongs to a different manifest');
  }
  applyState.finalVerificationProgress ??= {
    schemaVersion: 1,
    manifestGeneratedAt: manifest.generatedAt,
    startedAt: new Date().toISOString(),
    pages: {},
  };
}

const active = manifest.pages.filter(page => page.operation === 'retain');
const archivedTargets = manifest.pages.filter(page => page.operation === 'archive');
const activeIds = new Set(active.map(page => page.id));
const archivedTargetIds = new Set(archivedTargets.map(page => page.id));
if (manifest.pages.length !== 346 || active.length !== 322 || archivedTargets.length !== 24 ||
    active.filter(page => page.kind === 'note').length !== 251 ||
    active.filter(page => page.kind === 'container').length !== 71 ||
    new Set(manifest.pages.map(page => page.id)).size !== 346) {
  throw Error('Manifest count or identity invariant failed');
}

const auth = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.pi/agent/mcp-auth.json'), 'utf8'))[`mcp__jira|${url}`];
if (!auth?.tokens?.access_token || auth.tokensExpireAt < Date.now() + 120000) throw Error('MCP OAuth expired');
const client = new McpClient({ name: 'verify-final-project-layout', version: '1.0', requestTimeoutMs: 20000 });

function unwrap(result) {
  let value = result.structuredContent ?? result.content?.find(item => item.type === 'text')?.text;
  for (let index = 0; index < 4 && typeof value === 'string'; index++) {
    try { value = JSON.parse(value); } catch { break; }
  }
  if (result.isError || value?.error) throw Error(`MCP error (${value?.statusCode ?? 'unknown status'})`);
  return value?.data ?? value;
}

const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
async function call(name, arguments_) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return unwrap(await client.callTool(name, arguments_, { timeoutMs: 20000 }));
    } catch (error) {
      const rateLimited = error.status === 429 || /(?:status |MCP error \()429\b/.test(error.message);
      const transient = ['ECONNRESET', 'ETIMEDOUT', 'EPIPE'].includes(error.cause?.code) ||
        /fetch failed|request timed out/i.test(error.message);
      if ((!rateLimited && !transient) || attempt === 4) throw error;
      await sleep(rateLimited ? 60000 + (attempt * 2000) : 1000 * (2 ** attempt));
    }
  }
  throw Error('Unreachable retry state');
}

const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const normalizeText = body => body.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const bodyDigest = body => ({
  exact: sha(body),
  semantic: sha(JSON.stringify({
    text: normalizeText(body),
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

async function readContent(contentId) {
  return call('getConfluenceContent', {
    cloudId,
    content_id: contentId,
    detail: 'full',
    content_format: 'html',
  });
}

async function readRestriction(contentId) {
  return call('executeRead', {
    name: 'getConfluenceContentRestrictionState',
    cloudId,
    inputs: { contentId },
  });
}

function assertActiveAncestry(page, liveById) {
  const seen = new Set([page.id]);
  let parentId = String(liveById.get(page.id).parentId);
  while (parentId !== rootId) {
    if (seen.has(parentId)) throw Error(`Parent cycle for ${page.sourceKey}`);
    seen.add(parentId);
    const parent = liveById.get(parentId);
    if (!parent) throw Error(`Page is outside Projects ancestry: ${page.sourceKey}`);
    parentId = String(parent.parentId);
  }
}

function verifyLocalSources() {
  if (!fs.existsSync(sourceRoot)) throw Error('Local source archive is missing');
  const files = [];
  const visit = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(fullPath);
      else if (entry.isFile()) files.push(fullPath);
    }
  };
  visit(sourceRoot);
  const markdownFiles = files.filter(file => file.toLowerCase().endsWith('.md'));
  const otherFiles = files.filter(file => !file.toLowerCase().endsWith('.md'));
  if (markdownFiles.length !== 287 || otherFiles.length !== 30) throw Error('Local source archive count changed');
  const missingRetainedNotes = active.filter(page => page.kind === 'note')
    .filter(page => !fs.existsSync(path.join(sourceRoot, ...page.sourceKey.split(' / '))));
  if (missingRetainedNotes.length) throw Error('A retained local source note is missing');
  return { markdownFiles: markdownFiles.length, otherFiles: otherFiles.length, retainedNoteFilesPresent: 251 };
}

try {
  await client.connect(new StreamableHttpTransport({
    url,
    headers: { Authorization: `Bearer ${auth.tokens.access_token}` },
    openGetStream: false,
  }));
  for (const query of [
    'getConfluenceSpace',
    'getConfluenceContentDescendants',
    'listConfluenceContent',
    'getConfluenceContentRestrictionState',
    'listConfluenceAttachments',
  ]) await call('discover', { query, limit: 1 });
  const space = await call('executeRead', {
    name: 'getConfluenceSpace',
    cloudId,
    inputs: { spaceIdOrKey: spaceId },
  });
  if (String(space.id) !== spaceId || space.type !== 'personal') throw Error('Unexpected destination space');

  const [descendants, currentSpacePages, archivedSpacePages] = await Promise.all([
    listDescendants(),
    listSpacePages('current'),
    listSpacePages('archived'),
  ]);
  const liveById = new Map(descendants.map(page => [String(page.id), page]));
  const currentById = new Map(currentSpacePages.map(page => [String(page.id), page]));
  const archivedById = new Map(archivedSpacePages.map(page => [String(page.id), page]));
  if (liveById.size !== descendants.length || currentById.size !== currentSpacePages.length ||
      archivedById.size !== archivedSpacePages.length) throw Error('Duplicate content ID in inventory');
  if (descendants.length !== 322 || currentSpacePages.length !== 324 || archivedSpacePages.length !== 30) {
    throw Error('Final exact page counts differ from the verified migration result');
  }
  if ([...liveById.keys()].some(id => !activeIds.has(id)) || active.some(page => !liveById.has(page.id))) {
    throw Error('Projects descendants do not exactly match the 322 active manifest pages');
  }
  if (archivedTargets.some(page => !archivedById.has(page.id) || currentById.has(page.id))) {
    throw Error('A former project-container placeholder is not archived');
  }

  const expectedOtherArchivedIds = new Set([
    ...manifest.policy.preservedArchivedEmptyProjects.map(page => String(page.id)),
    ...(migrationState.redactedPhase?.archivedDuplicates ?? []).map(page => String(page.pageId)),
  ]);
  const otherArchivedIds = archivedSpacePages.map(page => String(page.id)).filter(id => !archivedTargetIds.has(id));
  if (expectedOtherArchivedIds.size !== 6 || otherArchivedIds.length !== 6 ||
      otherArchivedIds.some(id => !expectedOtherArchivedIds.has(id))) {
    throw Error('Non-layout archived page inventory changed');
  }

  const duplicateCurrentTitles = new Map();
  for (const page of currentSpacePages) {
    if (!duplicateCurrentTitles.has(page.title)) duplicateCurrentTitles.set(page.title, []);
    duplicateCurrentTitles.get(page.title).push(String(page.id));
  }
  if ([...duplicateCurrentTitles.values()].some(ids => ids.length > 1)) throw Error('Current space has duplicate titles');

  for (const page of active) {
    const live = liveById.get(page.id);
    if (live.title !== page.desiredTitle || String(live.parentId) !== page.desiredParentId || live.status !== 'current') {
      throw Error(`Title, parent, or status mismatch for ${page.sourceKey}`);
    }
    assertActiveAncestry(page, liveById);
  }

  const liveTitles = descendants.map(page => page.title);
  if (liveTitles.some(title => /\.md(?:$|\s|\()/i.test(title))) throw Error('A live Projects title still contains .md');
  if (liveTitles.some(title => /[()[\]]/.test(title))) throw Error('A live Projects title retains an old parenthetical or bracket suffix');
  if (liveTitles.some(title => /^(?:chezmoi|dotfiles)$| - (?:chezmoi|dotfiles)$/i.test(title))) {
    throw Error('A deleted chezmoi or dotfiles hierarchy was recreated');
  }
  const deletedProjectIds = new Set(Object.entries(migrationState.pages)
    .filter(([key]) => ['chezmoi', 'dotfiles'].includes(key.split(' / ')[0]))
    .map(([, page]) => String(page.id)));
  if (currentSpacePages.some(page => deletedProjectIds.has(String(page.id)))) {
    throw Error('A deleted chezmoi or dotfiles page is current');
  }

  const documents = liveById.get(manifest.policy.documentsPageId);
  const sasha = liveById.get(manifest.policy.sashaPageId);
  if (documents?.title !== 'Documents' || String(documents.parentId) !== rootId ||
      sasha?.title !== 'sasha-ateeb' || String(sasha.parentId) !== manifest.policy.documentsPageId) {
    throw Error('Documents and sasha-ateeb hierarchy is incorrect');
  }

  const decisionSessionLeaves = active.filter(page => {
    const parts = page.sourceKey.split(' / ');
    return parts.length === 3 && ['decisions', 'sessions'].includes(parts[1]);
  });
  const qualifiedKey = manifest.policy.onlyQualifiedDecisionOrSessionLeaf.sourceKey;
  const qualifiedLeaves = [];
  for (const page of decisionSessionLeaves) {
    const clean = page.sourceKey.split(' / ').at(-1).replace(/\.md$/i, '');
    const expected = page.sourceKey === qualifiedKey ? `${clean} - pe-terraform-network-infra` : clean;
    if (page.desiredTitle !== expected || liveById.get(page.id).title !== expected) {
      throw Error(`Unexpected decision/session suffix for ${page.sourceKey}`);
    }
    if (expected !== clean) qualifiedLeaves.push(page.sourceKey);
  }
  if (qualifiedLeaves.length !== 1 || qualifiedLeaves[0] !== qualifiedKey) {
    throw Error('Decision/session qualifier count differs from the approved single collision');
  }

  const localSourceInventory = verifyLocalSources();
  const progressPages = writeState ? applyState.finalVerificationProgress.pages : {};
  const pendingPages = [...active, ...archivedTargets].filter(page => !progressPages[page.id]).slice(0, maxPages);
  await mapConcurrent(pendingPages, 3, async page => {
    const [content, restriction] = await Promise.all([readContent(page.id), readRestriction(page.id)]);
    const checkpoint = applyState.pages[page.id];
    if (page.operation === 'retain') {
      if (String(content.id) !== page.id || content.spaceId !== spaceId || content.title !== page.desiredTitle ||
          typeof content.body?.value !== 'string' || !content.body.value.length) {
        throw Error(`Full page readback failed for ${page.sourceKey}`);
      }
      if (restriction.state !== 'VIEW_RESTRICTED') throw Error(`Page is not view-restricted: ${page.sourceKey}`);
      const currentDigest = bodyDigest(content.body.value);
      let bodyMethod;
      if (checkpoint?.status === 'verified') {
        if (!digestPreserved(checkpoint.baselinePublished, currentDigest) ||
            !digestPreserved(checkpoint.verifiedPublished, currentDigest)) {
          throw Error(`Body integrity failed for ${page.sourceKey}`);
        }
        bodyMethod = 'apply-baseline';
      } else {
        const parts = page.sourceKey.split(' / ');
        const expectedText = `Notes for ${parts.at(-1)}.`;
        if (page.kind !== 'container' || page.titleChange || page.parentChange || normalizeText(content.body.value) !== expectedText) {
          throw Error(`Unchanged placeholder body failed integrity check for ${page.sourceKey}`);
        }
        bodyMethod = 'unchanged-container-expected-body';
      }
      if (/knowledge-base\/projects|\/Users\/[^\s<]*\/Documents\/Notes\/knowledge-base/i.test(content.body.value)) {
        throw Error(`Forbidden legacy source path in ${page.sourceKey}`);
      }
      progressPages[page.id] = {
        sourceKey: page.sourceKey,
        status: 'active-verified',
        bodyMethod,
        publishedDigest: currentDigest,
        restriction: restriction.state,
        verifiedAt: new Date().toISOString(),
      };
      if (writeState) saveState();
    } else {
      const expectedText = `Project notes for ${page.sourceKey}.`;
      if (String(content.id) !== page.id || content.spaceId !== spaceId || content.title !== page.oldTitle ||
          normalizeText(content.body?.value ?? '') !== expectedText || checkpoint?.status !== 'archived' ||
          !digestPreserved(checkpoint.baselinePublished, bodyDigest(content.body.value))) {
        throw Error(`Archived placeholder integrity failed for ${page.sourceKey}`);
      }
      if (restriction.state !== 'VIEW_RESTRICTED' || checkpoint.baselineRestriction !== 'VIEW_RESTRICTED') {
        throw Error(`Archived placeholder is not view-restricted: ${page.sourceKey}`);
      }
      progressPages[page.id] = {
        sourceKey: page.sourceKey,
        status: 'archived-verified',
        bodyMethod: 'archive-baseline',
        publishedDigest: bodyDigest(content.body.value),
        restriction: restriction.state,
        verifiedAt: new Date().toISOString(),
      };
      if (writeState) saveState();
    }
  });

  const completedProgress = writeState ? Object.keys(progressPages).length : pendingPages.length;
  if (writeState && completedProgress < 346) {
    const partialResult = {
      mode: 'verify-and-write-state',
      complete: false,
      verifiedThisRun: pendingPages.length,
      verifiedTotal: completedProgress,
      remaining: 346 - completedProgress,
      layoutChecks: 'passed',
    };
    throw Object.assign(Error('Partial verification completed'), { partialResult });
  }
  if (!writeState && maxPages < 346) {
    const partialResult = {
      mode: 'verify',
      complete: false,
      verifiedThisRun: pendingPages.length,
      remaining: 346 - pendingPages.length,
      layoutChecks: 'passed',
    };
    throw Object.assign(Error('Partial verification completed'), { partialResult });
  }

  const progressRecords = Object.values(progressPages);
  const baselineBodyPages = progressRecords.filter(page => page.status === 'active-verified' && page.bodyMethod === 'apply-baseline').length;
  const unchangedPlaceholderBodies = progressRecords.filter(page => page.status === 'active-verified' && page.bodyMethod === 'unchanged-container-expected-body').length;
  const archivedBodyPages = progressRecords.filter(page => page.status === 'archived-verified').length;
  const viewRestrictedPages = progressRecords.filter(page => page.restriction === 'VIEW_RESTRICTED').length;
  if (writeState && (baselineBodyPages !== 297 || unchangedPlaceholderBodies !== 25 ||
      archivedBodyPages !== 24 || viewRestrictedPages !== 346)) {
    throw Error('Body/privacy verification coverage mismatch');
  }

  const attachmentPages = active.filter(page => page.attachmentNames.length);
  await mapConcurrent(attachmentPages, 2, async page => {
    const attachments = await listAttachments(page.id);
    const names = attachments.map(attachment => attachment.title).sort();
    if (JSON.stringify(names) !== JSON.stringify(page.attachmentNames)) {
      throw Error(`Attachment inventory changed for ${page.sourceKey}`);
    }
  });

  const completedAt = new Date().toISOString();
  const checks = {
    exactManifestCounts: true,
    exactSpaceCounts: true,
    everyActiveTitleAndParent: true,
    everyActivePageUnderProjects: true,
    everyPageBodyPreserved: true,
    everyPageViewRestricted: true,
    documentsAndSashaHierarchy: true,
    noLiveProjectContainerPlaceholders: true,
    noMarkdownExtensionsInTitles: true,
    noOldParentheticalTitles: true,
    onlyApprovedDecisionSessionQualifier: true,
    noRecreatedChezmoiOrDotfiles: true,
    attachmentsPreserved: true,
    localSourceArchivePreserved: true,
  };
  const finalVerification = {
    completed: true,
    completedAt,
    manifestGeneratedAt: manifest.generatedAt,
    counts: {
      sourceManifestPages: 346,
      activeProjectsDescendants: 322,
      activeNotes: 251,
      activeContainers: 71,
      archivedFormerProjectContainers: 24,
      retainedMigrationPagesAccountedFor: 346,
      currentSpacePages: 324,
      archivedSpacePages: 30,
      unchangedArchivedPagesOutsideLayout: 6,
      bodyVerifiedPages: 346,
      viewRestrictedPages: 346,
      attachmentPages: 2,
      decisionSessionQualifiedLeaves: 1,
    },
    bodyVerification: {
      activePagesWithApplyBaseline: baselineBodyPages,
      unchangedContainersWithExpectedBody: unchangedPlaceholderBodies,
      archivedContainersWithApplyBaseline: archivedBodyPages,
    },
    localSourceInventory,
    checks,
  };
  if (writeState) {
    applyState.finalVerification = finalVerification;
    delete applyState.finalVerificationProgress;
    saveState();
  }
  console.log(JSON.stringify({
    mode: writeState ? 'verify-and-write-state' : 'verify',
    completedAt,
    retainedPagesVerified: 346,
    activeUnderProjects: 322,
    archivedFormerContainers: 24,
    bodyVerified: 346,
    viewRestricted: 346,
    currentSpacePages: 324,
    archivedSpacePages: 30,
    checks: Object.values(checks).every(Boolean) ? 'passed' : 'failed',
  }));
} catch (error) {
  if (error.partialResult) console.log(JSON.stringify(error.partialResult));
  else throw error;
} finally {
  await client.close();
}
