import { m } from '#lib/paraglide/messages.js'
import { Conflict } from '../../commands/errors'
import { randomUUID } from 'node:crypto'
import type { Project } from '../../../types'
import { previewCopy, verifyCopyPreview } from './copy-preview'
import { validateDependencyGraph } from '../../../domains/sequences/dependencies'
import type { EditorEdit } from '../../../commands/editor'
import { db, readProject, source, store } from '../../db'
import { pageSizeOf, sameSize } from '../../../page-format'

export function copyPages(p: Project, args: Extract<EditorEdit, { name: 'copy_pages' }>['args']) {
  const currentSource = readProject(args.sourceProjectId),
    input = {
      sourceProjectId: args.sourceProjectId,
      sourceCurrentRevision: currentSource.revision,
      sourceRevision: args.sourceRevision,
      targetProjectId: p.id,
      targetRevision: p.revision,
      pageIds: args.pageIds
    }
  if (!verifyCopyPreview(input, args.token)) throw new Conflict(m.app_db_preview_expired())
  const from = readProject(args.sourceProjectId, args.sourceRevision)
  const plan = previewCopy(db(), from, p, args.pageIds, source, currentSource)
  if (!plan.valid) throw Error(m.app_db_import_unverified())
  const ids = new Map(plan.pages.map((item) => [item.id, randomUUID()]))
  const defaultSize = pageSizeOf(p)
  const individuallySized = new Set(from.pages.filter(({ pageSize }) => pageSize).map(({ id }) => id))
  const register = db().prepare(
    'INSERT OR IGNORE INTO project_assets(project,hash,name) SELECT ?,hash,name FROM project_assets WHERE project=? AND hash=?'
  )
  for (const item of plan.pages) for (const hash of item.assetHashes) register.run(p.id, from.id, hash)
  for (const item of plan.pages) {
    const original = source(item.version),
      id = ids.get(item.id)!,
      index = p.pages.length
    const version = store(p.id, id, {
      title: original.title,
      notes: '',
      html: original.html,
      css: original.css,
      js: original.js
    })
    p.pages.push({
      id,
      title: item.title,
      version,
      x: (index % 4) * 372,
      y: Math.floor(index / 4) * 238,
      visibility: item.visibility,
      ...(individuallySized.has(item.id) || !sameSize(item.pageSize, defaultSize) ? { pageSize: item.pageSize } : {}),
      origin: {
        sourceProjectId: from.id,
        sourceRevision: from.revision,
        sourcePageId: item.id,
        sourceVersion: item.version
      }
    })
  }
  const dependencies = { ...p.dependencies }
  for (const item of plan.pages) {
    const requires = item.requires.filter((id) => ids.has(id)).map((id) => ids.get(id)!),
      companions = item.companions.filter((id) => ids.has(id)).map((id) => ids.get(id)!)
    if (requires.length || companions.length) dependencies[ids.get(item.id)!] = { requires, companions }
  }
  validateDependencyGraph(p, dependencies)
  p.dependencies = dependencies
  return { pageIds: plan.pages.map((item) => ids.get(item.id)!), missing: plan.missing }
}
