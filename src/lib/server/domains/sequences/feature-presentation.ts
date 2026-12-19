import { pageSizeOf } from '../../../page-format'
import { m } from '#lib/paraglide/messages.js'
import { parseDocument, DomUtils } from 'htmlparser2'
import { db, source } from '../../db'
import { resolveActivePresentation } from '#lib/domains/sequences/presentation.ts'
import { sequenceState } from '#lib/domains/sequences/group-order.ts'
import { referencedAssetHashes } from '../../../domains/library/asset-references.ts'
import { readRevision } from '../knowledge/revision-read'

export function presentationPage(input: {
  projectId: string
  pageId: string
  revision: number
  sequenceId?: string | null
}) {
  const snapshot = readRevision(input.projectId, input.revision)
  const project = snapshot.project,
    card = project.pages.find((page) => page.id === input.pageId)
  if (!card) throw Error(m.app_slide_missing())
  const sequenceId = input.sequenceId === undefined ? (project.activeGroupId ?? null) : input.sequenceId
  const { order } = sequenceState(project, sequenceId)
  const resolved = resolveActivePresentation(
    { ...project, activeGroupId: sequenceId ?? undefined, order },
    card.id,
    source(card.version)
  )
  // Agent responses keep source references. Only the rendering surfaces fetch the binary content.
  const hashes = referencedAssetHashes(resolved)
  if (hashes.length) {
    const linked = db().prepare(
      'SELECT 1 FROM version_assets v JOIN project_assets p ON p.hash=v.hash WHERE v.version=? AND p.project=? AND v.hash=?'
    )
    for (const hash of hashes)
      if (!linked.get(card.version, project.id, hash)) throw Error(m.app_library_unlinked_asset({ hash }))
  }
  const result = {
    ...card,
    pageSize: pageSizeOf(project, card),
    ...resolved,
    presentationRevision: project.revision,
    currentRevision: snapshot.newerRevision,
    sequenceId
  }
  snapshot.assertCurrent()
  return result
}
export function comparePresentations(input: { projectId: string; revision?: number }) {
  const snapshot = readRevision(input.projectId, input.revision)
  const project = snapshot.project
  const sources = [
    {
      id: 'base',
      name: m.app_default_group(),
      order: project.activeGroupId ? (project.baseOrder ?? project.order) : project.order,
      groupId: undefined
    },
    ...project.slideGroups.map((s) => ({
      id: s.id,
      name: s.name,
      order: project.activeGroupId === s.id ? project.order : s.order,
      groupId: s.id
    }))
  ]
  const result = sources.map((slideGroup) => {
    const context = { ...project, order: slideGroup.order, activeGroupId: slideGroup.groupId }
    const content: Record<string, Record<string, string>> = {},
      titles: Record<string, string> = {}
    for (const pageId of slideGroup.order) {
      const page = project.pages.find((item) => item.id === pageId)
      if (!page) throw Error(m.app_comparison_slide_outside_group({ id: pageId }))
      titles[pageId] = page.title
      const html = resolveActivePresentation(context, pageId, source(page.version)).html
      const doc = parseDocument(html)
      const elements = DomUtils.findAll(
        (node) => 'attribs' in node && typeof node.attribs['data-element-id'] === 'string',
        doc.children
      )
      const values: Record<string, string> = Object.create(null)
      for (const element of elements) {
        const id = element.attribs['data-element-id']
        if (Object.hasOwn(values, id))
          throw Error(m.app_comparison_duplicate_text_id({ title: page.title, id }))
        values[id] = DomUtils.textContent(element)
      }
      content[pageId] = values
    }
    return {
      id: `${project.revision}:${slideGroup.id}`,
      name: slideGroup.name,
      revision: project.revision,
      order: slideGroup.order,
      content,
      titles
    }
  })
  snapshot.assertCurrent()
  return result
}
