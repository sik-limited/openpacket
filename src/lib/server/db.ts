import { DEFAULT_WORKSPACE } from '../workspace-url.ts'
import { workspaceDirectory, workspaceLocal, workspaceId } from './workspace.ts'
import { defaultPageSize, pageSizeOf, sameSize } from '../page-format'
import { m } from '#lib/paraglide/messages.js'
import { transaction } from './transaction'
import { initializeReceipts } from './commands/receipts'
import { Conflict, OperationError } from './commands/errors'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { Slide, Project, ProjectType, Card, Summary, History, PageSize } from '../types'
import { initializeAuthoringMemory } from './domains/memory/learning'
import { initializeMemory } from './domains/memory/vectors'
import { createPageSource, validatePageDocument } from '../karma/page-document'
import { indexPage } from './wiki'
import { blank, example, type SampleSlides } from './samples'
import { resumeTemplate } from './resume-template'
import { initializeAssets, putAsset, removeUnusedAssets } from './domains/library/assets'
import { setVersionAssets } from './domains/library/asset-refs'
import { initializeSubmissions } from './domains/history/freeze'
import { referencedAssetHashes } from '../domains/library/asset-references'

export const workspaceEvents = workspaceLocal(() => new EventEmitter().setMaxListeners(0))
function open() {
  const dir = workspaceDirectory()
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(join(dir, 'portfolio.sqlite'))
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
  CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, revision INTEGER NOT NULL, updated INTEGER NOT NULL, data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS versions(version INTEGER PRIMARY KEY, source TEXT NOT NULL, wiki TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS history(project TEXT NOT NULL,revision INTEGER NOT NULL,at INTEGER NOT NULL,kind TEXT NOT NULL,label TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(project, revision));
  CREATE TABLE IF NOT EXISTS history_origins(
    project TEXT NOT NULL, revision INTEGER NOT NULL, source TEXT NOT NULL, command TEXT NOT NULL,
    PRIMARY KEY(project, revision)) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS history_steps ON history(project,revision,kind);
  CREATE TABLE IF NOT EXISTS project_deletions(id TEXT PRIMARY KEY, delete_at INTEGER NOT NULL, data TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS project_deletions_deadline ON project_deletions(delete_at);
  CREATE TABLE IF NOT EXISTS sample_setup(id INTEGER PRIMARY KEY CHECK (id = 1));
  CREATE TABLE IF NOT EXISTS shared_skills(id TEXT PRIMARY KEY) WITHOUT ROWID;`)
  initializeAssets(db)
  initializeSubmissions(db)
  initializeMemory(db)
  initializeAuthoringMemory(db)
  initializeReceipts(db)
  return db
}
export const db = workspaceLocal(open)
function decodeProject(data: string): Project {
  return JSON.parse(data) as Project
}
export function readProject(id: string, rev?: number): Project {
  const row = rev
    ? db().prepare(`SELECT history.data FROM history JOIN projects ON projects.id=history.project
        WHERE history.project=? AND history.revision=?`).get(id, rev)
    : db().prepare('SELECT data FROM projects WHERE id=?').get(id)
  if (!row) throw new Error(m.app_project_version_missing())
  return decodeProject(String(row.data))
}
export function source(version: number): Slide {
  const row = db().prepare('SELECT source FROM versions WHERE version=?').get(version)
  if (!row || row.source === 'null') throw new Error(m.app_db_slide_missing())
  return JSON.parse(String(row.source))
}
export function store(projectId: string, id: string, slide: Slide) {
  const raw = JSON.stringify(slide)
  if (raw.length > 12000000) throw Error(m.app_page_too_large())
  const check = validatePageDocument(createPageSource(slide))
  if (!check.valid)
    throw Error(check.issues.find((i) => i.severity === 'error')?.message ?? m.app_db_css_error())
  const version = Number(
    db()
      .prepare('INSERT INTO versions(source,wiki) VALUES(?,?)')
      .run(raw, JSON.stringify(indexPage(id, slide))).lastInsertRowid
  )
  setVersionAssets(db(), projectId, version, referencedAssetHashes(slide))
  return version
}
// Auto-flow only untouched cards. A hand-placed artboard keeps its coordinates.
function arrange(p: Project, cards = p.pages) {
  const cols = Math.max(4, Math.ceil(Math.sqrt(p.pages.length)))
  const occupied = p.pages.filter((c) => c.pinned || c.locked)
  let slot = 0
  for (const c of cards) {
    if (c.pinned || c.locked) continue
    do {
      c.x = (slot % cols) * 372
      c.y = Math.floor(slot / cols) * 238
      slot++
    } while (occupied.some((o) => Math.abs(o.x - c.x) < 310 && Math.abs(o.y - c.y) < 195))
  }
}
export function append(p: Project, slide: Slide, index = p.order.length) {
  if (index > p.order.length) throw Error(m.app_insertion_outside_group())
  const id = randomUUID(),
    i = p.pages.length
  p.pages.push({
    id,
    title: slide.title,
    version: store(p.id, id, slide),
    x: (i % 4) * 372,
    y: Math.floor(i / 4) * 238
  })
  p.order.splice(index, 0, id)
  arrange(p)
}
function writeProject(p: Project) {
  const data = JSON.stringify(p)
  db().prepare('INSERT OR REPLACE INTO projects VALUES(?,?,?,?)').run(p.id, p.revision, p.updated, data)
  return data
}
export function checkpoint(p: Project, label: string, kind = 'draft') {
  const current = p.slideGroups.find((slideGroup) => slideGroup.id === p.activeGroupId)
  if (current) current.order = p.order.slice()
  p.revision++
  const data = writeProject(p)
  db().prepare('INSERT INTO history VALUES(?,?,?,?,?,?)').run(p.id, p.revision, p.updated, kind, label, data)
  return p
}
export function create(
  title: string,
  {
    type = 'portfolio',
    pageSize = defaultPageSize(type),
    sample,
    updated = Date.now()
  }: {
    type?: ProjectType
    pageSize?: PageSize
    sample?: SampleSlides
    updated?: number
  } = {}
) {
  const p: Project = {
    id: randomUUID(),
    type,
    pageSize,
    title,
    revision: 0,
    updated,
    order: [],
    pages: [],
    slideGroups: [],
    sample: !!sample
  }
  // Register bundled assets in the same transaction as the first revision.
  if (sample || type === 'portfolio') writeProject(p)
  const register = (name: string, bytes: Uint8Array) => putAsset(db(), p.id, name, bytes).hash
  if (sample) {
    for (const slide of sample(register)) append(p, slide)
    for (const page of p.pages) page.visibility = 'public'
  } else {
    append(p, type === 'resume' ? resumeTemplate(title) : blank(title, register))
  }
  return checkpoint(p, m.app_history_created_project(), 'save')
}
function setupSample(sql: DatabaseSync) {
  if (workspaceId() !== DEFAULT_WORKSPACE || sql.prepare('SELECT 1 FROM sample_setup').get()) return
  transaction(sql, () => {
    if (!sql.prepare('INSERT OR IGNORE INTO sample_setup VALUES(1)').run().changes) return
    if (
      process.env.OPENPACKET_SAMPLES === 'off' ||
      sql.prepare('SELECT 1 FROM projects UNION ALL SELECT 1 FROM project_deletions LIMIT 1').get()
    ) return
    const { title, slides } = example()
    create(title, { sample: slides })
  })
}

export function removeSampleProject(id: string, expectedRevision: number) {
  const sql = db()
  const hashes = transaction(sql, () => {
    const row = sql.prepare('SELECT data FROM projects WHERE id=?').get(id)
    const project = row && decodeProject(String(row.data))
    if (!project || project.sample !== true)
      throw new OperationError(404, m.app_route_project_not_found())
    if (project.revision !== expectedRevision) throw new Conflict(m.app_db_new_changes(), project.revision)

    // Record completion for sample projects created before this setting existed.
    sql.prepare('INSERT OR IGNORE INTO sample_setup VALUES(1)').run()
    return purgeProject(sql, project)
  })
  cleanProjectAssets(sql, hashes)
  workspaceEvents().emit('change', id, expectedRevision + 1)
}

/** Copies and backup imports own new version IDs. Their provenance does not pin the source rows. */
export function purgeProject(sql: DatabaseSync, project: Project) {
  const { id } = project
  const allVersions = new Set<number>()
  const rememberVersions = ({ pages, evidence, proposals, defaultOverrides, slideGroups }: Project) => {
    for (const page of pages) allVersions.add(page.version)
    for (const item of evidence ?? []) allVersions.add(Number(item.source.version))
    for (const proposal of proposals ?? [])
      for (const change of proposal.changes) allVersions.add(Number(change.expectedVersion))
    for (const overrides of [defaultOverrides, ...(slideGroups ?? []).map((group) => group.overrides)])
      for (const entries of Object.values(overrides ?? {}))
        for (const entry of entries) allVersions.add(Number(entry.sourceVersion))
  }
  rememberVersions(project)
  for (const row of sql.prepare('SELECT data FROM history WHERE project=?').iterate(id))
    rememberVersions(decodeProject(String(row.data)))
  const hashes = sql.prepare('SELECT hash FROM project_assets WHERE project=?').all(id).map((row) => String(row.hash))
  sql.prepare('DELETE FROM projects WHERE id=?').run(id)
  sql.prepare('DELETE FROM project_deletions WHERE id=?').run(id)
  sql.prepare('DELETE FROM history_origins WHERE project=?').run(id)
  sql.prepare('DELETE FROM history WHERE project=?').run(id)
  sql.prepare('DELETE FROM project_assets WHERE project=?').run(id)
  sql.prepare('DELETE FROM submissions WHERE project_id=?').run(id)
  sql.prepare('DELETE FROM authoring_memory WHERE project=?').run(id)
  sql.prepare('DELETE FROM memory_vectors WHERE project=?').run(id)
  sql.prepare('DELETE FROM command_receipts WHERE project=?').run(id)
  const hasTable = sql.prepare("SELECT 1 FROM sqlite_schema WHERE name=? AND type='table'")
  if (hasTable.get('wiki_summaries')) sql.prepare('DELETE FROM wiki_summaries WHERE project=?').run(id)

  const ids = JSON.stringify([...allVersions].filter((version) => Number.isSafeInteger(version) && version > 0))
  const versionList = '(SELECT value FROM json_each(?))'
  sql.prepare(`DELETE FROM version_assets WHERE version IN ${versionList}`).run(ids)
  sql.prepare(`DELETE FROM asset_version_sets WHERE version IN ${versionList}`).run(ids)
  if (hasTable.get('thumbnail_cache'))
    sql.prepare(`DELETE FROM thumbnail_cache WHERE version IN ${versionList}`).run(ids)
  // Keep the highest rowid without its content so SQLite will allocate a fresh ID on the next edit.
  const highest = Number(sql.prepare('SELECT max(version) AS version FROM versions').get()!.version)
  sql.prepare(`DELETE FROM versions WHERE version<>? AND version IN ${versionList}`).run(highest, ids)
  sql.prepare(`UPDATE versions SET source='null', wiki='null' WHERE version=? AND version IN ${versionList}`).run(highest, ids)
  return hashes
}

export function cleanProjectAssets(sql: DatabaseSync, hashes: string[]) {
  try {
    removeUnusedAssets(sql, hashes)
  } catch (error) {
    // Physical cache cleanup runs after the project transaction has committed.
    console.error('Could not remove unused project assets', error)
  }
}

export function projectSummary(p: Project): Summary {
  const { id, type, title, revision, updated, sample } = p
  return { id, type, title, revision, updated, sample, cover: card(p, p.order[0]).version, count: p.pages.length }
}

export function list(): Summary[] {
  setupSample(db())
  return db()
    .prepare('SELECT data FROM projects ORDER BY updated DESC')
    .all()
    .map((row) => projectSummary(decodeProject(String(row.data))))
}
export function card(p: Project, id: string): Card {
  const c = p.pages.find((c) => c.id === id)
  if (!c) throw Error(m.app_db_slide_outside_project())
  return c
}
export function validOrder(p: Project, ids: string[]) {
  const library = new Set(p.pages.map((c) => c.id))
  if (!ids.length || new Set(ids).size !== ids.length || ids.some((id) => !library.has(id)))
    throw Error(m.app_db_missing_or_duplicate())
  return ids
}
export function history(p: Project, pageId?: string, before = p.revision + 1): History[] {
  const out: History[] = []
  let previousSize: PageSize | undefined
  let previousOverride = false
  for (const row of db()
    .prepare(
      `SELECT h.revision,h.at,h.kind,h.label,h.data,o.source,o.command
       FROM history h LEFT JOIN history_origins o USING (project,revision)
       WHERE h.project=? AND h.revision<? ORDER BY h.revision DESC`
    )
    .iterate(p.id, before)) {
    const { revision, at, label } = row
    const kind = row.kind === 'save' ? 'save' : 'draft'
    const state = pageId ? (JSON.parse(String(row.data)) as Project) : undefined
    const page = state?.pages.find((card) => card.id === pageId)
    if (pageId && !page) continue
    const size = state && page ? pageSizeOf(state, page) : undefined
    const prev = out.at(-1)
    if (
      page &&
      prev?.version === page.version &&
      prev.kind === 'draft' &&
      kind === 'draft' &&
      size &&
      previousSize &&
      sameSize(size, previousSize) &&
      !!page.pageSize === previousOverride
    )
      // Newer checkpoints for other slides share this version. Keep the revision that introduced it.
      out.pop()
    else if (out.length >= 100) break
    out.push({
      revision, at, kind, label, version: page?.version,
      source: row.source ?? 'unknown', command: row.command ?? undefined
    } as History)
    previousSize = size
    previousOverride = !!page?.pageSize
    if (!pageId && out.length >= 100) break
  }
  return out
}
