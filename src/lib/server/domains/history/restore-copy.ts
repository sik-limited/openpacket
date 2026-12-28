import { MAX_TRANSFER_BYTES } from '../../../commands/file-limits.ts'
import { transaction } from '../../transaction.ts'
import { indexPage } from '../../wiki.ts'
import { m } from '#lib/paraglide/messages.js'
import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { BACKUP_FORMAT, checksum, isArchive, readArchive, readArchiveFile } from './backup.ts'
import { closeSync, fstatSync, openSync, readFileSync, readSync } from 'node:fs'
import { initializeSubmissions } from './freeze.ts'
import { initializeAssets, registerAssetBytes, verifyAssetMime, MAX_ASSET_BYTES } from '../library/assets.ts'
import { pageSizeSchema } from '../../../commands/page-size.ts'
import { fileEvidenceAvailable } from '../knowledge/evidence-index.ts'

const optionalSize = pageSizeSchema.optional()
/** Text fields arrive as strings (version 1) or as lazy archive bytes (version 2). */
const text = (v: unknown): string => {
  if (typeof v === 'string') return v
  if (v && typeof v === 'object' && 'load' in v && typeof v.load === 'function') return v.load().toString('utf8')
  return fail()
}
const fail = (): never => {
  throw Error(m.app_backup_corrupt())
}
const object = (v: unknown): Record<string, any> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : fail()
const array = (v: unknown): any[] => (Array.isArray(v) ? v : fail())
const base64 = (v: unknown) => {
  if (Buffer.isBuffer(v)) return v
  if (v && typeof v === 'object' && 'load' in v && typeof v.load === 'function' && 'size' in v) {
    const bytes = v.load() as Buffer
    return bytes.length === v.size ? bytes : fail()
  }
  if (typeof v !== 'string' || v.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(v))
    return fail()
  return Buffer.from(v, 'base64')
}
/** Validate the complete archive before opening the write transaction. */
export function restoreBackup(db: DatabaseSync, bytes: Uint8Array) {
  if (isArchive(bytes)) return importBackup(db, readArchive(bytes))
  if (bytes.byteLength > MAX_TRANSFER_BYTES) throw Error(m.app_backup_too_large())
  // Version 1 backups: one JSON envelope with a JSON string payload and base64 media.
  let data: Record<string, any>
  try {
    const envelope = object(JSON.parse(Buffer.from(bytes).toString('utf8')))
    if (
      envelope.format !== BACKUP_FORMAT ||
      typeof envelope.payload !== 'string' ||
      checksum(envelope.payload) !== envelope.sha256
    )
      return fail()
    data = object(JSON.parse(envelope.payload))
  } catch {
    return fail()
  }
  return importBackup(db, data)
}
/** Restore from a file on disk; version 2 archives are read piece by piece, never whole. */
export function restoreBackupFile(db: DatabaseSync, path: string) {
  const fd = openSync(path, 'r')
  try {
    const head = Buffer.alloc(BACKUP_FORMAT.length + 3)
    readSync(fd, head, 0, head.length, 0)
    if (isArchive(head)) return importBackup(db, readArchiveFile(fd))
    if (fstatSync(fd).size > MAX_TRANSFER_BYTES) throw Error(m.app_backup_too_large())
  } finally {
    closeSync(fd)
  }
  return restoreBackup(db, readFileSync(path))
}
/** Validate parsed backup rows, then insert them as a new project with fresh IDs. */
export function importBackup(db: DatabaseSync, data: Record<string, any>) {
  const project = object(data.project),
    history = array(data.history).map(object),
    versions = array(data.versions).map(object),
    submissions = array(data.submissions).map(object)
  if (
    typeof project.id !== 'string' ||
    !Number.isSafeInteger(project.revision) ||
    !Number.isSafeInteger(project.updated)
  )
    return fail()
  const sourceVersions = new Set<number>(),
    versionOwners = new Map<number, string>()
  for (const row of versions) {
    if (
      !Number.isSafeInteger(row.version) ||
      row.version <= 0 ||
      sourceVersions.has(row.version) ||
      row.source === undefined ||
      row.wiki === undefined
    )
      return fail()
    sourceVersions.add(row.version)
    try {
      object(JSON.parse(text(row.source)))
      const wiki = object(JSON.parse(text(row.wiki)))
      if (typeof wiki.id !== 'string') return fail()
      versionOwners.set(row.version, wiki.id)
    } catch {
      return fail()
    }
  }
  const pageIds = new Map<string, string>(),
    groupIds = new Map<string, string>(),
    stackIds = new Map<string, string>()
  // States are parsed one at a time in each pass and dropped, so memory does not grow with history.
  const rows = [project, ...history]
  const loadState = (row: Record<string, any>) => {
    try {
      return object(JSON.parse(text(row.data)))
    } catch {
      return fail()
    }
  }
  let firstType: unknown
  const revisions = new Set<number>()
  for (const row of rows) {
    const state = loadState(row)
    if (state.id !== project.id || !Number.isSafeInteger(state.revision) || state.revision !== row.revision)
      return fail()
    if (!['portfolio', 'resume'].includes(state.type) || (firstType !== undefined && state.type !== firstType))
      return fail()
    if (!pageSizeSchema.safeParse(state.pageSize).success) return fail()
    const pages = array(state.pages),
      ids = new Set<string>()
    for (const p of pages.map(object)) {
      if (
        typeof p.id !== 'string' ||
        ids.has(p.id) ||
        versionOwners.get(p.version) !== p.id ||
        !optionalSize.safeParse(p.pageSize).success
      )
        return fail()
      ids.add(p.id)
      if (!pageIds.has(p.id)) pageIds.set(p.id, randomUUID())
    }
    const checkOrder = (v: unknown) => {
      if (array(v).some((id) => typeof id !== 'string' || !ids.has(id))) return fail()
    }
    checkOrder(state.order)
    if (state.baseOrder !== undefined) checkOrder(state.baseOrder)
    const checkRules = (rules: unknown) => {
      if (rules === undefined) return
      const r = object(rules)
      checkOrder(r.required)
      checkOrder(r.excluded)
      for (const item of array(r.fixed).map(object)) if (!ids.has(item.pageId)) return fail()
    }
    checkRules(state.defaultRules)
    if (state.coverPageId !== undefined && !ids.has(state.coverPageId)) return fail()
    const checkOverrides = (value: unknown) => {
      if (value === undefined) return
      for (const [id, entries] of Object.entries(object(value))) {
        if (!ids.has(id)) return fail()
        for (const item of array(entries).map(object)) {
          const version = Number(item.sourceVersion)
          if (
            typeof item.elementId !== 'string' ||
            typeof item.text !== 'string' ||
            typeof item.sourceVersion !== 'string' ||
            String(version) !== item.sourceVersion ||
            !sourceVersions.has(version) ||
            (versionOwners.has(version) && versionOwners.get(version) !== id)
          )
            return fail()
        }
      }
    }
    checkOverrides(state.defaultOverrides)
    if (state.dependencies !== undefined)
      for (const [id, value] of Object.entries(object(state.dependencies))) {
        if (!ids.has(id)) return fail()
        const dep = object(value)
        checkOrder(dep.requires)
        checkOrder(dep.companions)
      }
    if (state.authoringSkills !== undefined) {
      const skills = object(state.authoringSkills),
        snapshots = object(skills.snapshots)
      if (skills.defaultHash !== undefined && !snapshots[skills.defaultHash]) return fail()
      for (const [id, value] of Object.entries(object(skills.pages))) {
        if (!ids.has(id)) return fail()
        const binding = object(value)
        if (
          !['inherit', 'none', 'skill'].includes(binding.mode) ||
          (binding.mode === 'skill' && !snapshots[binding.hash])
        )
          return fail()
      }
    }
    const evidenceIds = new Set<string>()
    for (const item of array(state.evidence ?? []).map(object)) {
      const source = object(item.source),
        version = Number(source.version)
      if (
        typeof item.id !== 'string' ||
        evidenceIds.has(item.id) ||
        !ids.has(source.pageId) ||
        typeof source.version !== 'string' ||
        String(version) !== source.version ||
        !sourceVersions.has(version) ||
        !['page', 'file', 'url'].includes(source.kind) ||
        (source.kind === 'file' && (typeof source.path !== 'string' || !source.path))
      )
        return fail()
      evidenceIds.add(item.id)
    }
    const localGroups = new Set<string>()
    for (const slideGroup of array(state.slideGroups).map(object)) {
      if (typeof slideGroup.id !== 'string') return fail()
      if (localGroups.has(slideGroup.id)) return fail()
      localGroups.add(slideGroup.id)
      if (!groupIds.has(slideGroup.id)) groupIds.set(slideGroup.id, randomUUID())
      checkOrder(slideGroup.order)
      checkRules(slideGroup.rules)
      checkOverrides(slideGroup.overrides)
    }
    if (state.activeGroupId !== undefined && !localGroups.has(state.activeGroupId)) return fail()
    const compositions = new Set<string>()
    for (const item of array(state.compositions ?? []).map(object)) {
      if (typeof item.id !== 'string' || compositions.has(item.id) ||
          typeof item.name !== 'string' || typeof item.job !== 'string') return fail()
      compositions.add(item.id)
      const ids = array(item.groupIds)
      if (new Set(ids).size !== ids.length || ids.some((id) => !localGroups.has(id))) return fail()
      if (item.pageIds) checkOrder(item.pageIds)
      if (!ids.length && !item.pageIds?.length) return fail()
    }
    for (const group of array(state.stacks ?? []).map(object)) {
      if (typeof group.id !== 'string') return fail()
      if (!stackIds.has(group.id)) stackIds.set(group.id, randomUUID())
      checkOrder(group.pageIds)
    }
    firstType = state.type
  }
  for (const row of rows)
    for (const proposal of array(loadState(row).proposals ?? []).map(object)) {
      if (proposal.projectId !== project.id || !Number.isSafeInteger(proposal.expectedRevision)) return fail()
      for (const change of array(proposal.changes).map(object)) {
        const version = Number(change.expectedVersion)
        if (
          typeof change.pageId !== 'string' ||
          !pageIds.has(change.pageId) ||
          typeof change.expectedVersion !== 'string' ||
          String(version) !== change.expectedVersion ||
          !sourceVersions.has(version)
        )
          return fail()
      }
    }
  for (const row of history) {
    if (
      row.project !== project.id ||
      !Number.isSafeInteger(row.revision) ||
      revisions.has(row.revision) ||
      !Number.isSafeInteger(row.at) ||
      !['draft', 'save', 'undo', 'redo'].includes(row.kind) ||
      typeof row.label !== 'string'
    )
      return fail()
    revisions.add(row.revision)
  }
  if (!revisions.has(project.revision)) return fail()
  const submissionIds = new Map<string, string>()
  for (const row of submissions) {
    if (typeof row.id !== 'string' || submissionIds.has(row.id)) return fail()
    submissionIds.set(row.id, randomUUID())
    if (
      row.project_id !== project.id ||
      typeof row.id !== 'string' ||
      !Number.isSafeInteger(row.revision) ||
      !Number.isSafeInteger(row.created) ||
      !['pdf', 'png', 'jpg', 'zip'].includes(row.format) ||
      typeof row.snapshot !== 'string' ||
      typeof row.company !== 'string' ||
      typeof row.role !== 'string' ||
      typeof row.posting !== 'string'
    )
      return fail()
    const content = base64(row.bytes)
    if (!content.length) return fail()
    if (createHash('sha256').update(content).digest('hex') !== row.sha256) return fail()
    try {
      const snapshot = object(JSON.parse(row.snapshot))
      for (const page of array(snapshot.pages ?? []).map(object))
        if (!pageSizeSchema.safeParse(page.pageSize).success) return fail()
    } catch {
      return fail()
    }
  }
  for (const row of rows)
    for (const slideGroup of array(loadState(row).slideGroups).map(object)) {
      if (slideGroup.sourceSubmission !== undefined) {
        const ref = object(slideGroup.sourceSubmission)
        if (
          typeof ref.id !== 'string' ||
          !submissionIds.has(ref.id) ||
          typeof ref.projectId !== 'string' ||
          !Number.isSafeInteger(ref.revision)
        )
          return fail()
      }
    }
  const assets = array(data.assets ?? []).map(object),
    assetRefs = array(data.assetRefs ?? []).map(object),
    assetSets = array(data.assetSets ?? [])
  const hashes = new Set<string>(),
    sets = new Set<number>()
  for (const asset of assets) {
    if (typeof asset.hash !== 'string' || hashes.has(asset.hash) || typeof asset.name !== 'string')
      return fail()
    const content = base64(asset.bytes)
    if (
      !content.length ||
      content.length > MAX_ASSET_BYTES ||
      createHash('sha256').update(content).digest('hex') !== asset.hash
    )
      return fail()
    try {
      verifyAssetMime(content, asset.mime)
    } catch {
      return fail()
    }
    hashes.add(asset.hash)
  }
  for (const version of assetSets) {
    if (!sourceVersions.has(version) || sets.has(version)) return fail()
    sets.add(version)
  }
  const seenRefs = new Set<string>()
  for (const ref of assetRefs) {
    const key = `${ref.version}:${ref.hash}`
    if (!sets.has(ref.version) || !hashes.has(ref.hash) || seenRefs.has(key)) return fail()
    seenRefs.add(key)
  }
  const externalReferences = array(data.externalReferences ?? []).map(object)
  for (const ref of externalReferences)
    if (ref.kind !== 'file' || typeof ref.path !== 'string' || !ref.path || ref.included !== false)
      return fail()
  const externalStatus = externalReferences.map(({ path }) => ({
    kind: 'file' as const,
    path,
    included: false,
    available: fileEvidenceAvailable(path)
  }))
  initializeSubmissions(db)
  initializeAssets(db)
  const newId = randomUUID(),
    versionMap = new Map<number, number>()
  transaction(db, () => {
    const insertVersion = db.prepare('INSERT INTO versions(source,wiki) VALUES(?,?)')
    for (const row of versions) {
      const id = pageIds.get(versionOwners.get(row.version)!)
      if (!id) return fail()
      const source = text(row.source),
        wiki = indexPage(id, JSON.parse(source))
      versionMap.set(row.version, Number(insertVersion.run(source, JSON.stringify(wiki)).lastInsertRowid))
    }
    const remap = (v: any, key = ''): any => {
      if (Array.isArray(v)) return v.map((x) => remap(x, key))
      if (v && typeof v === 'object')
        return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, remap(x, k)]))
      if (key === 'version' && typeof v === 'number') return versionMap.get(v) ?? v
      if (typeof v !== 'string') return v
      if (key === 'id') return pageIds.get(v) ?? groupIds.get(v) ?? stackIds.get(v) ?? v
      if (['activeGroupId', 'groupIds', 'nextGroupIds'].includes(key)) return groupIds.get(v) ?? v
      if (
        [
          'order',
          'baseOrder',
          'pageIds',
          'pageId',
          'required',
          'excluded',
          'requires',
          'companions',
          'coverPageId'
        ].includes(key)
      )
        return pageIds.get(v) ?? v
      return v
    }
    const transform = (state: Record<string, any>) => {
      const copy = { ...remap(state), id: newId, sample: false }
      const remapOverrides = (value: Record<string, any[]> | undefined) =>
        value &&
        Object.fromEntries(
          Object.entries(value).map(([id, entries]) => [
            pageIds.get(id)!,
            entries.map((item) => ({
              ...item,
              sourceVersion: String(versionMap.get(Number(item.sourceVersion))!)
            }))
          ])
        )
      if (copy.defaultOverrides) copy.defaultOverrides = remapOverrides(copy.defaultOverrides)
      for (const slideGroup of copy.slideGroups) {
        if (slideGroup.overrides) slideGroup.overrides = remapOverrides(slideGroup.overrides)
        if (slideGroup.sourceSubmission)
          slideGroup.sourceSubmission.id = submissionIds.get(slideGroup.sourceSubmission.id)!
      }
      if (copy.evidence)
        for (const item of copy.evidence)
          item.source.version = String(versionMap.get(Number(item.source.version))!)
      if (copy.proposals)
        for (const proposal of copy.proposals) {
          proposal.projectId = newId
          for (const change of proposal.changes)
            change.expectedVersion = String(versionMap.get(Number(change.expectedVersion))!)
        }
      if (copy.dependencies)
        copy.dependencies = Object.fromEntries(
          Object.entries(copy.dependencies).map(([id, value]) => [pageIds.get(id) ?? id, value])
        )
      if (copy.authoringSkills)
        copy.authoringSkills.pages = Object.fromEntries(
          Object.entries(copy.authoringSkills.pages).map(([id, value]) => [pageIds.get(id) ?? id, value])
        )
      return copy
    }
    db.prepare('INSERT INTO projects VALUES(?,?,?,?)').run(
      newId,
      project.revision,
      project.updated,
      JSON.stringify(transform(loadState(project)))
    )
    const insertHistory = db.prepare('INSERT INTO history VALUES(?,?,?,?,?,?)')
    for (const row of history)
      insertHistory.run(
        newId,
        row.revision,
        row.at,
        row.kind,
        row.label,
        JSON.stringify(transform(loadState(row)))
      )
    const insertProjectAsset = db.prepare('INSERT INTO project_assets VALUES(?,?,?)')
    for (const asset of assets) {
      registerAssetBytes(db, asset.hash, asset.mime, base64(asset.bytes))
      insertProjectAsset.run(newId, asset.hash, asset.name)
    }
    for (const version of assetSets)
      db.prepare('INSERT INTO asset_version_sets VALUES(?)').run(versionMap.get(version)!)
    for (const ref of assetRefs)
      db.prepare('INSERT INTO version_assets VALUES(?,?)').run(versionMap.get(ref.version)!, ref.hash)
    const insertSubmission = db.prepare('INSERT INTO submissions VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    for (const row of submissions)
      insertSubmission.run(
        submissionIds.get(row.id)!,
        newId,
        row.revision,
        row.created,
        row.format,
        row.company,
        row.role,
        row.posting,
        row.snapshot,
        base64(row.bytes),
        row.sha256
      )
  })
  return {
    projectId: newId,
    externalReferences: externalStatus,
    missingExternalReferences: externalStatus.filter((ref) => !ref.available)
  }
}
