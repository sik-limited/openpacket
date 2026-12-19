import { EventEmitter } from 'node:events'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { join, resolve, relative, sep, isAbsolute } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { DEFAULT_WORKSPACE, WORKSPACE_HEADER, workspacePattern, type Workspace } from '../workspace-url.ts'

const context = new AsyncLocalStorage<Workspace>()
const catalogs = new Map<string, DatabaseSync>()
const root = () => resolve(process.env.OPENPACKET_DATA || '.data/workspaces')

function catalog() {
  const directory = root()
  const cached = catalogs.get(directory)
  if (cached) return cached
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const sql = new DatabaseSync(join(directory, 'catalog.sqlite'))
  sql.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS workspaces(id TEXT PRIMARY KEY, name TEXT NOT NULL, normalized TEXT NOT NULL UNIQUE);
    INSERT OR IGNORE INTO workspaces VALUES('default', 'Personal', 'personal');
    CREATE TABLE IF NOT EXISTS conversation_workspaces(
      fingerprint TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS gallery(
      singleton INTEGER PRIMARY KEY CHECK(singleton=1),
      id TEXT NOT NULL REFERENCES workspaces(id), selection TEXT NOT NULL
    );
    INSERT OR IGNORE INTO gallery VALUES(1, 'default', lower(hex(randomblob(16))));`)
  catalogs.set(directory, sql)
  return sql
}

// Shared by MCP processes and agent CLI invocations, including resumed conversations.
// The unique key makes simultaneous first calls in different workspaces mutually exclusive.
export function bindConversation(fingerprint: string) {
  const sql = catalog()
  const id = workspaceId()
  const lookup = sql.prepare('SELECT workspace_id FROM conversation_workspaces WHERE fingerprint=?')
  const existing = lookup.get(fingerprint)
  if (existing) return existing.workspace_id === id
  const inserted = sql
    .prepare('INSERT OR IGNORE INTO conversation_workspaces(fingerprint, workspace_id) VALUES (?, ?)')
    .run(fingerprint, id)
  return !!inserted.changes || lookup.get(fingerprint)?.workspace_id === id
}

// The shared gallery selection never retargets an open page or a running job.
type Selection = { id: string; selection: string }
const galleryChanges = new WeakMap<DatabaseSync, EventEmitter>()
function changes() {
  const db = catalog()
  if (!galleryChanges.has(db)) galleryChanges.set(db, new EventEmitter().setMaxListeners(0))
  return galleryChanges.get(db)!
}

export function gallerySelection(): Selection {
  const row = catalog().prepare('SELECT id, selection FROM gallery WHERE singleton=1').get()!
  return { id: String(row.id), selection: String(row.selection) }
}

export function selectWorkspace(id: string) {
  if (!lookupWorkspace(id)) return
  // A fresh token also catches A → B → A while a client was disconnected.
  const result = catalog()
    .prepare('UPDATE gallery SET id=?, selection=lower(hex(randomblob(16))) WHERE singleton=1 AND id<>?')
    .run(id, id)
  const selected = gallerySelection()
  if (result.changes) changes().emit('change', selected)
  return selected
}

export function watchGallery(send: (value: Selection) => void) {
  const events = changes()
  events.on('change', send)
  send(gallerySelection())
  return () => {
    events.off('change', send)
  }
}

export function workspaceId() {
  return context.getStore()?.id ?? DEFAULT_WORKSPACE
}

export function lookupWorkspace(id: string) {
  if (!workspacePattern.test(id)) return
  const row = catalog().prepare('SELECT id,name FROM workspaces WHERE id=?').get(id)
  return row ? { id: String(row.id), name: String(row.name) } : undefined
}

export function currentWorkspace(): Workspace {
  return context.getStore() ?? lookupWorkspace(DEFAULT_WORKSPACE)!
}
export function listWorkspaces(): Workspace[] {
  return catalog()
    .prepare('SELECT id,name FROM workspaces ORDER BY rowid')
    .all()
    .map(({ id, name }) => ({ id: String(id), name: String(name) }))
}

function directoryFor(id: string) {
  const directory = join(root(), id)
  const stat = lstatSync(directory, { throwIfNoEntry: false })
  if (stat && !stat.isDirectory()) throw new Error('Invalid workspace directory')
  const file = lstatSync(join(directory, 'portfolio.sqlite'), { throwIfNoEntry: false })
  if (file && (!file.isFile() || file.nlink > 1)) throw new Error('Invalid workspace database')
  return directory
}

// A local user may choose external evidence or import folders, but another workspace is never an external source.
export function workspaceFileAllowed(path: string) {
  const canonical = (path: string) => {
    try {
      return realpathSync.native(path)
    } catch {
      return resolve(path)
    }
  }
  const allowed = (base: string, file: string) => {
    const rel = relative(base, file)
    return (
      isAbsolute(rel) ||
      rel === '..' ||
      rel.startsWith('..' + sep) ||
      rel === workspaceId() ||
      rel.startsWith(workspaceId() + sep)
    )
  }
  const directory = root()
  return allowed(directory, resolve(path)) && allowed(canonical(directory), canonical(path))
}

export function workspaceDirectory() {
  return directoryFor(workspaceId())
}

// Name uniqueness and ID allocation are independent from the contents of each workspace.
export function saveWorkspace(name: string, create: boolean): Workspace | undefined {
  const normalized = name.normalize('NFC').toLowerCase()
  const id = create ? randomUUID() : workspaceId()
  const sql = catalog()
  const result = create
    ? sql
        .prepare('INSERT OR IGNORE INTO workspaces(name,normalized,id) VALUES(?,?,?)')
        .run(name, normalized, id)
    : sql.prepare('UPDATE OR IGNORE workspaces SET name=?,normalized=? WHERE id=?').run(name, normalized, id)
  return result.changes ? { id, name } : undefined
}

export function requestedWorkspace(url: URL, headers: Headers) {
  const ids = url.searchParams.getAll('workspace')
  const header = headers.get(WORKSPACE_HEADER)
  if (ids.length > 1 || (header !== null && ids.length && header !== ids[0])) return
  const id = header ?? ids[0] ?? DEFAULT_WORKSPACE
  return lookupWorkspace(id)
}

export function withWorkspace<T>(workspace: Workspace, run: () => T): T {
  return context.run(workspace, run)
}

// Each resource owns a typed pool. Never fall back to a different database after losing request context.
export function workspaceLocal<T>(make: () => T) {
  const values = new Map<string, T>()
  return () => {
    const workspace = context.getStore()
    if (!workspace) throw Error('Workspace context required')
    const directory = join(root(), workspace.id)
    if (!values.has(directory)) values.set(directory, make())
    return values.get(directory)!
  }
}
