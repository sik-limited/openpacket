import { MAX_TRANSFER_BYTES } from '../../../commands/file-limits.ts'
import { transaction } from '../../transaction.ts'
import { indexPage } from '../../wiki.ts'
import { m } from '#lib/paraglide/messages.js'
import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { BACKUP_FORMAT, checksum } from './backup.ts'
import { initializeSubmissions } from './freeze.ts'
import { initializeAssets, registerAssetBytes, verifyAssetMime, MAX_ASSET_BYTES } from '../library/assets.ts'
import { pageSizeSchema } from '../../../commands/page-size.ts'
import { fileEvidenceAvailable } from '../knowledge/evidence-index.ts'

const optionalSize = pageSizeSchema.optional()
const fail = (): never => {
  throw Error(m.app_backup_corrupt())
}
const object = (v: unknown): Record<string, any> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : fail()
const array = (v: unknown): any[] => (Array.isArray(v) ? v : fail())
const base64 = (v: unknown) => {
  if (typeof v !== 'string' || v.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(v))
    return fail()
  return Buffer.from(v, 'base64')
}
/** Validate the complete archive before opening the write transaction. */
export function restoreBackup(db: DatabaseSync, bytes: Uint8Array) {
  if (bytes.byteLength > MAX_TRANSFER_BYTES) throw Error(m.app_backup_too_large())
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
      typeof row.source !== 'string' ||
      typeof row.wiki !== 'string'
    )
      return fail()
    sourceVersions.add(row.version)
    try {
      object(JSON.parse(row.source))
      const wiki = object(JSON.parse(row.wiki))
      if (typeof wiki.id !== 'string') return fail()
      versionOwners.set(row.version, wiki.id)
    } catch {
      return fail()
    }
  }
  const pageIds = new Map<string, string>(),
    groupIds = new Map<string, string>(),
    stackIds = new Map<string, string>()
  const states: Record<string, any>[] = []
  const revisions = new Set<number>()
  for (const row of [project, ...history]) {
    if (typeof row.data !== 'string') return fail()
    let state: Record<string, any>
    try {
      state = object(JSON.parse(row.data))
    } catch {
      return fail()
    }
    if (state.id !== project.id || !Number.isSafeInteger(state.revision) || state.revision !== row.revision)
      return fail()
    if (!['portfolio', 'resume'].includes(state.type) || (states.length && state.type !== states[0].type))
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
    for (const group of array(state.stacks ?? []).map(object)) {
      if (typeof group.id !== 'string') return fail()
      if (!stackIds.has(group.id)) stackIds.set(group.id, randomUUID())
      checkOrder(group.pageIds)
    }
    states.push(state)
  }
  for (const state of states)
    for (const proposal of array(state.proposals ?? []).map(object)) {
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
  for (const state of states)
    for (const slideGroup of array(state.slideGroups).map(object)) {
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
      const wiki = indexPage(id, JSON.parse(row.source))
      versionMap.set(row.version, Number(insertVersion.run(row.source, JSON.stringify(wiki)).lastInsertRowid))
    }
    const remap = (v: any, key = ''): any => {
      if (Array.isArray(v)) return v.map((x) => remap(x, key))
      if (v && typeof v === 'object')
        return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, remap(x, k)]))
      if (key === 'version' && typeof v === 'number') return versionMap.get(v) ?? v
      if (typeof v !== 'string') return v
      if (key === 'id') return pageIds.get(v) ?? groupIds.get(v) ?? stackIds.get(v) ?? v
      if (key === 'activeGroupId') return groupIds.get(v) ?? v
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
    const transformed = states.map((state) => {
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
    })
    db.prepare('INSERT INTO projects VALUES(?,?,?,?)').run(
      newId,
      project.revision,
      project.updated,
      JSON.stringify(transformed[0])
    )
    const insertHistory = db.prepare('INSERT INTO history VALUES(?,?,?,?,?,?)')
    history.forEach((row, i) =>
      insertHistory.run(newId, row.revision, row.at, row.kind, row.label, JSON.stringify(transformed[i + 1]))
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
