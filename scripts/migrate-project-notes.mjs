#!/usr/bin/env node
// Purpose: resumably import screened project Markdown into private Confluence classic pages.
// Usage: node scripts/migrate-project-notes.mjs [max-notes]; rerun until remaining is zero.
// Never log note bodies, OAuth values, upload commands, or raw server errors.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

const pkg = '/opt/homebrew/Cellar/pi-coding-agent/1.5.2/libexec/lib/node_modules/@earendil-works/pi-coding-agent/node_modules/@earendil-works/pi-mcp/dist/index.js';
const { McpClient, StreamableHttpTransport } = await import(pkg);
const url = 'https://mcp.atlassian.com/v2/mcp';
const cloudId = 'scoutmotors.atlassian.net';
const spaceId = '612597834';
const rootId = '1939734579';
const pilotId = '1938456666';
const source = path.join(os.homedir(), 'Documents/Notes/knowledge-base/projects');
const stateFile = path.resolve('tmp/pi-long-task/2026-12-01T15-28-22-938Z-b19dd9a3/migration-state.json');
const maxNotes = Number(process.argv[2] ?? 45);
if (!Number.isInteger(maxNotes) || maxNotes < 1 || maxNotes > 300) throw Error('max-notes must be 1..300');
const auth = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.pi/agent/mcp-auth.json')))[`mcp__jira|${url}`];
if (!auth?.tokens?.access_token || auth.tokensExpireAt < Date.now() + 120000) throw Error('MCP OAuth expired: refresh via pi mcp list');
const client = new McpClient({ name: 'project-notes-import', version: '1.0', requestTimeoutMs: 30000 });
let state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile)) : { pages: {}, exclusions: {}, attachments: {}, errors: {}, pilotUpdated: false };
// The legacy importer uses flattened titles and would recreate user-deleted project trees
if (Object.entries(state.pages).some(([key, page]) => page.archived || (page.title && page.title !== key))) {
  throw Error('Legacy importer disabled after hierarchy cleanup; update its naming and deletion safeguards before reuse');
}
const save = () => { fs.mkdirSync(path.dirname(stateFile), { recursive: true }); fs.writeFileSync(stateFile, JSON.stringify(state, null, 2)); };
function unwrap(r) {
  let value = r.structuredContent ?? r.content.find(x => x.type === 'text')?.text;
  for (let i = 0; i < 2 && typeof value === 'string'; i++) { try { value = JSON.parse(value); } catch { break; } }
  if (r.isError || value?.error) throw Error(`MCP error (${value?.statusCode ?? 'unknown status'})`);
  return value?.data ?? value;
}
const call = async (name, args) => unwrap(await client.callTool(name, args, { timeoutMs: 30000 }));
function walk(dir) { return fs.readdirSync(dir, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name)).flatMap(e => e.isDirectory() ? walk(path.join(dir,e.name)) : e.isFile() ? [path.join(dir,e.name)] : []); }
const projects = fs.readdirSync(source, { withFileTypes: true }).filter(x => x.isDirectory()).map(x => x.name).sort();
const allFiles = walk(source);
const markdown = allFiles.filter(x => x.toLowerCase().endsWith('.md'));
const otherFiles = allFiles.filter(x => !x.toLowerCase().endsWith('.md'));
const attachmentAllowlist = new Set([
  'nutanix-ndb/reports/body_sapient-db-performance-verification.docx',
  'production-network/investigations/plant-tgw-srx-migration/plant-network-migration.pptx',
]);
// Reject credential-like values, even if they might be only examples or op:// references.
const suspect = /-----BEGIN (?:RSA |EC |OPENSSH |PRIVATE |CERTIFICATE)|(?:password|client_secret|api[_-]?key|token|private[_-]?key)\s*[:=]\s*[^\s${<>\[\]`]{6,}|op:\/\/|Bearer\s+[A-Za-z0-9._-]{18,}/i;
const forbidden = /(?:\/~)?(?:\/Users\/[^\s)`"<>]*\/)?(?:Documents\/Notes\/)?knowledge-base\/projects(?:\/[^\s)`"<>]*)?/gi;
const personalPath = /(?:~|\/Users\/[^\s/]+)\/Documents\/Notes\/knowledge-base(?:\/[^\s)`"<>]*)?/gi;
function screen(file) {
  const raw = fs.readFileSync(file, 'utf8');
  if (suspect.test(raw)) return { exclusion: 'suspect-credential-reference' };
  let body = raw.replace(personalPath, '[local project notes]').replace(forbidden, '[local project notes]');
  if (forbidden.test(body) || personalPath.test(body)) return { exclusion: 'unsanitized-path' };
  return { body, hash: crypto.createHash('sha256').update(body).digest('hex') };
}
async function read(id) { return call('getConfluenceContent', { cloudId, content_id: id, detail: 'full', content_format: 'html' }); }
async function update(id, body, format='html') {
  const current = await read(id);
  if (current.spaceId !== spaceId) throw Error('Content in wrong space');
  return call('updateConfluenceContent', { cloudId, contentId: id, snapshotToken: current.snapshotToken, body: { format, value: body }, minorEdit: true });
}
const byTitle = new Map();
async function indexPages() {
  let cursor;
  do {
    const res = await call('searchConfluence', { cloudId, cql: `type=page AND ancestor=${rootId}`, limit: 100, ...(cursor ? {cursor} : {}) });
    for (const item of res.results ?? []) {
      const title = item.content?.title ?? item.title;
      if (byTitle.has(title) && byTitle.get(title) !== item.content?.id) throw Error('Duplicate title in destination');
      byTitle.set(title, item.content?.id);
    }
    cursor = res._links?.next ? new URL(res._links.next, 'https://scoutmotors.atlassian.net').searchParams.get('cursor') : res.nextCursor;
  } while (cursor);
}
async function ensure(title, parentId, body, format='html') {
  let id = byTitle.get(title) ?? state.pages[title]?.id;
  if (id) return { id, created: false };
  const created = await call('createConfluenceContent', { cloudId, parent: { spaceId, parentContentId: parentId }, contentType: 'page', title, body: { format, value: body }, private: true });
  id = created.id ?? created.content?.id;
  if (!id) throw Error('Create returned no page ID');
  byTitle.set(title, id);
  state.pages[title] = { id, kind: 'container' };
  save();
  return { id, created: true };
}
try {
  await client.connect(new StreamableHttpTransport({url, headers:{Authorization: `Bearer ${auth.tokens.access_token}`}, openGetStream: false}));
  // Required MCP discovery and guide reads happen before any write, even on resumptions.
  for (const query of ['getConfluenceSpace', 'getContentFormatGuide', 'createConfluenceAttachment', 'listConfluenceAttachments']) await call('discover', {query, limit: 1});
  const space = await call('executeRead', {name:'getConfluenceSpace', cloudId, inputs:{spaceIdOrKey:spaceId}});
  if (space.id !== spaceId || space.type !== 'personal') throw Error('Unexpected destination space');
  for (const toolName of ['createConfluencePage', 'updateConfluencePage']) {
    await call('executeRead', {name:'getContentFormatGuide', inputs:{toolName}});
    await call('executeRead', {name:'getContentFormatGuide', inputs:{toolName,reference:'page-html/v1/embeddings'}});
  }
  if ((await read(rootId)).spaceId !== spaceId) throw Error('Projects page not in target space');
  if ((await read(pilotId)).spaceId !== spaceId) throw Error('Pilot page not in target space');
  await indexPages();
  if (byTitle.get('chezmoi') !== pilotId) throw Error('Pilot missing or incorrect parent');
  if (!state.pilotUpdated) {
    await update(pilotId, '<p>Project notes for the chezmoi dotfiles repository.</p>');
    state.pilotUpdated = true; save();
  }
  let processed = 0, created = 0, reused = 0, failed = 0;
  for (const project of projects) {
    if (processed >= maxNotes) break;
    const projectPages = markdown.filter(f => path.relative(source,f).split(path.sep)[0] === project);
    let projectId;
    try { projectId = (await ensure(project, rootId, `<p>Project notes for ${project}.</p>`)).id; }
    catch (e) { console.log('container-error', project, e.message.replace(/\([^)]*\)/g,'(details hidden)')); failed++; continue; }
    for (const file of projectPages) {
      const relative = path.relative(source,file).split(path.sep);
      const title = relative.join(' / ');
      if (state.pages[title]?.kind === 'note' || state.exclusions[title]) continue;
      const checked = screen(file);
      if (checked.exclusion) { state.exclusions[title] = checked.exclusion; save(); continue; }
      if (processed >= maxNotes) break;
      processed++;
      try {
        let parentId = projectId;
        for (let depth=2; depth<relative.length; depth++) {
          const dirTitle = relative.slice(0,depth).join(' / ');
          parentId = (await ensure(dirTitle,parentId,`<p>Notes for ${relative[depth-1]}.</p>`)).id;
        }
        const existing = byTitle.get(title);
        const {id,created:wasCreated} = await ensure(title,parentId,checked.body,'markdown');
        if (existing) { const current = await read(id); if (!current.body?.value?.includes(checked.body.slice(0,Math.min(80,checked.body.length)))) await update(id,checked.body,'markdown'); reused++; }
        else if (wasCreated) created++;
        state.pages[title] = {id,kind:'note',hash:checked.hash};
        delete state.errors[title]; save();
      } catch (e) { state.errors[title] = e.message.replace(/\([^)]*\)/g,'(details hidden)'); save(); failed++; }
    }
  }
  // Only the two Office files passed a separate read-only scan of zip XML for secrets and legacy paths.
  // Everything else is a log, executable, credential/certificate artifact, OS file, or unreviewed config.
  for (const file of otherFiles) {
    const relative = path.relative(source, file).split(path.sep).join('/');
    if (!attachmentAllowlist.has(relative)) {
      state.attachments[relative] = {status:'excluded',reason:'unsafe-or-unsupported-type'};
      continue;
    }
    if (state.attachments[relative]?.status === 'uploaded') continue;
    if (processed >= maxNotes) continue;
    try {
      const segments = relative.split('/');
      let parentId = (await ensure(segments[0],rootId,`<p>Project notes for ${segments[0]}.</p>`)).id;
      for (let depth=2; depth<segments.length; depth++) {
        parentId = (await ensure(segments.slice(0,depth).join(' / '),parentId,`<p>Notes for ${segments[depth-1]}.</p>`)).id;
      }
      const filename = segments.at(-1);
      let list = await call('executeRead',{name:'listConfluenceAttachments',cloudId,inputs:{contentId:parentId,limit:250}});
      if (!(list.results??[]).some(a => a.title===filename)) {
        const prepared = await call('executeWrite',{name:'createConfluenceAttachment',cloudId,inputs:{contentId:parentId,localFilePath:file,fileSize:fs.statSync(file).size}});
        if (!prepared.uploadCommand?.startsWith('curl ')) throw Error('Unsupported upload command');
        const result = spawnSync('/bin/sh',['-c',prepared.uploadCommand],{encoding:'utf8',timeout:45000,maxBuffer:1024*1024});
        if (result.status !== 0 || result.error) throw Error('Local attachment upload failed');
        list = await call('executeRead',{name:'listConfluenceAttachments',cloudId,inputs:{contentId:parentId,limit:250}});
        if (!(list.results??[]).some(a=>a.title===filename)) throw Error('Attachment not listed after upload');
      }
      state.attachments[relative] = {status:'uploaded',contentId:parentId};
    } catch (e) { state.attachments[relative] = {status:'error',reason:e.message.replace(/\([^)]*\)/g,'(details hidden)')}; }
    save();
  }
  save();
  const notes = Object.values(state.pages).filter(x=>x.kind==='note').length;
  const attachmentCounts = Object.values(state.attachments).reduce((acc,x)=>(acc[x.status]=(acc[x.status]??0)+1,acc),{});
  console.log(JSON.stringify({projects:projects.length,sourceNotes:markdown.length,importedNotes:notes,excludedNotes:Object.keys(state.exclusions).length,unresolvedNotes:markdown.length-notes-Object.keys(state.exclusions).length,created,reused,failed,pilotUpdated:state.pilotUpdated,destinationPagesIndexed:byTitle.size,sourceAttachments:otherFiles.length,attachmentCounts}));
} finally { await client.close(); }
