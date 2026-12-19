import { m } from '#lib/paraglide/messages.js'
import { fileEvidenceStatus } from './evidence-index.ts'
import { Conflict } from '../../commands/errors'
import { pageText } from '../../../karma/page-document'
import { evidenceIssues } from '../../../domains/knowledge/validate-evidence'
import { extractRequirements } from '../../../domains/matching/recommend'
import { jobHash } from '../matching/evidence'
import type { Project, Card, Slide } from '../../../types'
import type { EditorCommand } from '../../../commands/editor'

export function replaceEvidence(
  project: Project,
  page: Card,
  slide: Slide,
  { pageId, items, urlChecks = [] }: Extract<EditorCommand, { name: 'save_page_evidence' }>['args']
) {
  const text = pageText(slide.html) ?? ''
  if (items.length > 500 || new Set(items.map((item) => item.id)).size !== items.length)
    throw Error(m.app_db_invalid_evidence())
  const other = (project.evidence ?? []).filter((item) => item.source.pageId !== pageId)
  if (items.some((item) => other.some((previous) => previous.id === item.id)))
    throw Error(m.app_db_duplicate_evidence())
  if (
    new Set(urlChecks.map((check) => check.id)).size !== urlChecks.length ||
    urlChecks.some((check) => !items.some((item) => item.id === check.id && item.source.kind === 'url'))
  )
    throw Error(m.app_db_url_check_invalid())
  const checks = new Map(urlChecks.map((check) => [check.id, check.available]))
  const normalized = items.map((item) => {
    if (item.source.pageId !== pageId || item.source.version !== String(page.version))
      throw new Conflict(m.app_db_evidence_source_changed())
    const issues = evidenceIssues(item)
    if (issues.length) throw Error(issues.join(' '))
    if (item.source.kind === 'page' && item.source.end > text.length) throw Error(m.app_db_source_offset())
    if (item.source.kind === 'file') {
      const status = fileEvidenceStatus(item.source.path)
      if (status === 'blocked') throw Error(m.app_db_evidence_file_scope())
      return {
        ...item,
        source: {
          ...item.source,
          available: status === 'available',
          checkedAt: new Date().toISOString()
        }
      }
    }
    if (item.source.kind === 'url') {
      const old = (project.evidence ?? []).find((entry) => entry.id === item.id)
      const same =
        old?.source.kind === 'url' &&
        old.source.url === item.source.url &&
        old.source.version === item.source.version &&
        old.source.pageId === pageId
      const available = checks.get(item.id)
      const verified =
        available !== undefined
          ? { available, checkedAt: new Date().toISOString() }
          : same && old.source.kind === 'url'
            ? { available: old.source.available, checkedAt: old.source.checkedAt }
            : {}
      return {
        ...item,
        source: {
          kind: 'url' as const,
          pageId,
          version: item.source.version,
          url: item.source.url,
          ...verified
        }
      }
    }
    return structuredClone(item)
  })
  project.evidence = [...other, ...normalized]
}
export function replaceRequirementLinks(
  project: Project,
  { job, links, requirements }: Extract<EditorCommand, { name: 'save_requirement_links' }>['args']
) {
  const reqs = new Set((requirements ?? extractRequirements(job)).map((r) => r.id))
  if (
    (!job.trim() && !requirements) ||
    links.length > 5000 ||
    new Set(links.map((l) => JSON.stringify([l.requirementId, l.evidenceId]))).size !== links.length ||
    links.some(
      (l) => !reqs.has(l.requirementId) || !(project.evidence ?? []).some((item) => item.id === l.evidenceId)
    )
  )
    throw Error(m.app_db_requirement_link_invalid())
  project.requirementEvidence = {
    ...project.requirementEvidence,
    [jobHash(job, requirements)]: structuredClone(links)
  }
}
