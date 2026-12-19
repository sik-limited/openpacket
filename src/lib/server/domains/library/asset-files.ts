import { m } from '#lib/paraglide/messages.js'
import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync,
  constants,
  fstatSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { beforeCommit } from '../../transaction.ts'

// A private in-memory SQLite database has no containing directory and must not write into the user's workspace.
const transient = new WeakMap<DatabaseSync, Map<string, Buffer>>()
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

function filePath(sql: DatabaseSync, hash: string, create: boolean) {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw Error(m.app_asset_invalid_identifier())
  const file = sql.location()
  if (!file) return
  let path = dirname(file)
  for (const segment of ['assets', hash.slice(0, 2)]) {
    path = join(path, segment)
    if (create) mkdirSync(path, { recursive: true, mode: 0o700 })
    if (!lstatSync(path).isDirectory()) throw Error(m.app_asset_integrity())
  }
  return join(path, hash)
}

export function readAssetFile(sql: DatabaseSync, hash: string, size: number): Buffer {
  try {
    const path = filePath(sql, hash, false)
    let bytes: Buffer
    if (path) {
      const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      try {
        const stat = fstatSync(fd)
        if (!stat.isFile() || stat.size !== size) throw Error()
        bytes = readFileSync(fd)
      } finally {
        closeSync(fd)
      }
    } else {
      const stored = transient.get(sql)?.get(hash)
      if (!stored) throw Error()
      bytes = Buffer.from(stored)
    }
    if (bytes.length !== size || digest(bytes) !== hash) throw Error()
    return bytes
  } catch {
    throw Error(m.app_asset_integrity())
  }
}

export function removeAssetFile(sql: DatabaseSync, hash: string) {
  try {
    const path = filePath(sql, hash, false)
    if (path) unlinkSync(path)
    else transient.get(sql)?.delete(hash)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

export function saveAssetFile(sql: DatabaseSync, hash: string, bytes: Uint8Array) {
  const registered = !!sql.prepare('SELECT 1 FROM assets WHERE hash=?').get(hash)
  beforeCommit(sql, () => {
    if (!bytes.length || digest(bytes) !== hash) throw Error(m.app_asset_integrity())
    const path = filePath(sql, hash, true)
    if (!path) {
      const files = transient.get(sql) ?? new Map<string, Buffer>()
      if (files.has(hash)) return
      transient.set(sql, files)
      files.set(hash, Buffer.from(bytes))
      return () => {
        files.delete(hash)
      }
    }
    // No user-controlled name or relative URL participates in the path. Never replace a shared file.
    if (lstatSync(path, { throwIfNoEntry: false })) {
      readAssetFile(sql, hash, bytes.length)
      return
    }
    const temp = path + '.' + randomUUID() + '.tmp'
    try {
      writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600, flush: true })
      linkSync(temp, path)
    } finally {
      if (lstatSync(temp, { throwIfNoEntry: false })) unlinkSync(temp)
    }
    if (!registered) return () => unlinkSync(path)
  })
}
