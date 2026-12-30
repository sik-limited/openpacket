import { recall } from '../domains/memory/recall'
import { pageSizeOf } from '../../page-format'
import { sequenceState } from '../../domains/sequences/group-order'
import { buildPageOutline } from '../../karma/page-document'
import { jobHash, verifiedLinks } from '../domains/matching/evidence'
import { reviewRecommendation } from '../domains/matching/recommendation'
import { publicEvidenceBoundary } from '../domains/knowledge/evidence-source'
import { readRevision } from '../domains/knowledge/revision-read'
import { prepareImport } from '../domains/library/import-pages'
import { parseDocument, DomUtils } from 'htmlparser2'
import { resolveContent } from '../../domains/sequences/content'
import { resolvePresentation } from '../../domains/sequences/presentation'
import { publicProject, selectedSkill } from '../domains/authoring-skills/bindings'
import { inspectDependencies } from '../../domains/sequences/dependencies'
import type { EditorQuery } from '../../commands/editor'
import { card, history, list, source, validOrder } from '../db'

export function queryEditor(cmd: EditorQuery, fields?: string[], agent = false) {
  if (cmd.name === 'list_projects') return list()
  const snapshot = readRevision(
    cmd.args.projectId,
    'atRevision' in cmd.args ? cmd.args.atRevision : undefined,
    cmd.name === 'review_recommendation' ? cmd.args.revision : undefined
  )
  const p = snapshot.project
  switch (cmd.name) {
    case 'get_project':
      if (cmd.args.atRevision !== undefined) snapshot.assertCurrent()
      return publicProject(p, cmd.args.atRevision !== undefined)
    case 'review_recommendation': {
      const { job, limit, target, requirements, sequenceId } = cmd.args
      const linked = verifiedLinks(p, job, source, requirements, snapshot.current)
      const result = reviewRecommendation(p, job, limit, target, linked, source, {
        sequenceId,
        requirements,
        publicPages: publicEvidenceBoundary(p, snapshot.current).pages
      })
      snapshot.assertCurrent()
      return {
        ...result,
        currentRevision: snapshot.newerRevision,
        jobHash: jobHash(job, requirements)
      }
    }
    case 'preview_import_pages': {
      const result = prepareImport(cmd.args)
      return {
        ...result,
        pages: result.pages.map(({ path, title, duplicateOf, assetHashes }) => ({
          path,
          title,
          duplicateOf,
          assetHashes
        })),
        assets: result.assets.map(({ hash, path, bytes }) => ({ hash, path, size: bytes.length }))
      }
    }
    case 'get_page': {
      const c = card(p, cmd.args.pageId)
      // Metadata lives on the card. Skip loading potentially multi-megabyte source for metadata reads.
      const wants = (key: string) => !fields || fields.some((path) => path === key || path.startsWith(key + '.'))
      const content = cmd.args.outline
        ? wants('outline') && { outline: buildPageOutline(source(c.version), { offset: cmd.args.offset }) }
        : ['html', 'css', 'js', 'notes', 'title'].some(wants) && source(c.version)
      const result = {
        revision: p.revision,
        currentRevision: snapshot.newerRevision,
        ...c,
        pageSize: pageSizeOf(p, c),
        ...content,
        authoringMemory: agent && cmd.args.atRevision === undefined && wants('authoringMemory')
          ? recall(p, c.id) : undefined
      }
      snapshot.assertCurrent()
      if (cmd.args.atRevision === undefined || !wants('authoringSkill')) return result
      const selection = selectedSkill(p, c.id)
      return {
        ...result,
        authoringSkill: {
          mode: selection.mode,
          id: selection.skill?.id,
          hash: selection.skill?.hash,
          diskStatus: selection.diskStatus
        }
      }
    }
    case 'inspect_presentation_page': {
      const c = card(p, cmd.args.pageId),
        slide = source(c.version)
      const { slideGroup, order } = sequenceState(p, cmd.args.sequenceId)
      const overrides = (slideGroup ? slideGroup.overrides : p.defaultOverrides)?.[c.id] ?? []
      const content = resolveContent(slide.html, String(c.version), overrides)
      const doc = parseDocument(slide.html)
      const elements = DomUtils.findAll((node) => 'attribs' in node, doc.children)
      const targets = elements
        .filter((node) => node.attribs['data-element-id'] !== undefined)
        .map((node) => ({ elementId: node.attribs['data-element-id'], text: DomUtils.textContent(node) }))
      const slots = elements
        .filter(
          (node) =>
            node.attribs['data-common-key'] !== undefined || node.attribs['data-template'] !== undefined
        )
        .map((node) => ({
          commonKey: node.attribs['data-common-key'],
          template: node.attribs['data-template']
        }))
      let resolvedHtml: string | undefined, error: string | undefined
      try {
        resolvedHtml = resolvePresentation({ ...p, order }, c.id, slide, {
          overrides: slideGroup ? slideGroup.overrides : p.defaultOverrides,
          values: p.commonValues,
          coverPageId: p.coverPageId,
          numberCover: slideGroup ? slideGroup.numberCover : p.defaultNumberCover
        }).html
      } catch (e) {
        error = e instanceof Error ? e.message : String(e)
      }
      const result = {
        revision: p.revision,
        currentRevision: snapshot.newerRevision,
        pageId: c.id,
        sourceVersion: c.version,
        targets,
        slots,
        overrides,
        conflicts: content.conflicts,
        resolvedHtml,
        error
      }
      snapshot.assertCurrent()
      return result
    }
    case 'inspect_sequence': {
      const { order: current, rules } = sequenceState(p, cmd.args.sequenceId)
      const order = validOrder(p, cmd.args.order ?? current)
      return {
        revision: p.revision,
        order,
        ...inspectDependencies(p, order, rules)
      }
    }
    case 'history':
      return history(p, cmd.args.pageId, cmd.args.before)
  }
}
