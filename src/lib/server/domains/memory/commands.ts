import { transaction } from '../../transaction'
import { loadMemory, memoryView, updateMemory } from './learning'
import { m } from '#lib/paraglide/messages.js'
import type { MemoryCommand } from '../../../commands/memory'
import { publicEvidence } from '../../../domains/knowledge/evidence'
import { db, readProject, source } from '../../db'
import { searchMemory, wiki, matchJob, pageContext, projectGraph } from '../knowledge/search'
import { readSummary, generateSummary } from '../knowledge/summaries'
import { localSummary } from '../knowledge/local-summary'
import { publicSummary } from '../knowledge/public-summary'
import { readRevision } from '../knowledge/revision-read'

export async function executeMemory(cmd: MemoryCommand) {
  if (cmd.name === 'update_authoring_memory') {
    const {projectId, expectedRevision, expectedMemoryVersion, change} = cmd.args
    return transaction(db(), () => {
      const {project} = readRevision(projectId, undefined, expectedRevision)
      return updateMemory(db(), project, expectedMemoryVersion, change)
    })
  }
  if (cmd.name === 'search_memory')
    return searchMemory(cmd.args.projectId, cmd.args.query, cmd.args.limit, cmd.args)
  const snapshot = readRevision(cmd.args.projectId, 'atRevision' in cmd.args ? cmd.args.atRevision : undefined)
  const p = snapshot.project
  switch (cmd.name) {
    case 'get_authoring_memory':
      return memoryView(p, loadMemory(db(), p.id))
    case 'get_page_context': {
      const result = pageContext(p, cmd.args.pageId, cmd.args.scope ?? 'public', snapshot.current)
      snapshot.assertCurrent()
      return result
    }
    case 'get_wiki': {
      const result = wiki(p, cmd.args.scope ?? 'public', snapshot.current)
      snapshot.assertCurrent()
      return result
    }
    case 'match_job':
      return matchJob(p, cmd.args.job, cmd.args.limit ?? 12)
    case 'get_wiki_summary':
    case 'generate_wiki_summary': {
      const { pageId, scope = 'public' } = cmd.args
      const inScope = (page: (typeof p.pages)[number]) =>
        !page.archived && (scope === 'editor' || page.visibility === 'public')
      const page = p.pages.find((card) => card.id === pageId && inScope(card))
      if (!page) throw Error(m.app_slide_missing())
      if (scope === 'public' && source(page.version).notes.trim())
        return {
          status: 'unavailable',
          message: m.app_db_summary_private_notes()
        }
      const summary =
        cmd.name === 'get_wiki_summary'
          ? readSummary(db(), p.id, pageId)
          : await generateSummary(db(), p.id, pageId, localSummary)
      const current = readProject(p.id)
      const available = new Map(current.pages.filter(inScope).map((card) => [card.id, card.version]))
      if (!available.has(pageId)) throw Error(m.app_slide_missing())
      if (available.get(pageId) !== page.version)
        return { status: 'stale', message: m.app_db_summary_needs_review() }
      if (summary.status !== 'ready') return summary
      const authorized = summary.sentences.every(({ sources }) =>
        sources.every(
          (citation) =>
            available.get(citation.pageId) === citation.version &&
            (scope === 'editor' || citation.field === 'body')
        )
      )
      if (!authorized) return { status: 'unavailable', message: m.app_db_summary_no_public_sources() }
      return scope === 'public' ? publicSummary(summary) : summary
    }
    case 'get_public_evidence': {
      const graph = projectGraph(
        p,
        'public',
        snapshot.current,
        cmd.args.pageId ? { pageIds: [cmd.args.pageId] } : undefined
      )
      const ids = new Set(
        [...graph.nodes.values()].flatMap((node) => node.references.map(({ citation }) => citation.id))
      )
      const evidence = (p.evidence ?? []).filter((item) => ids.has(item.id))
      snapshot.assertCurrent()
      return { revision: p.revision, currentRevision: snapshot.newerRevision, evidence: publicEvidence(evidence, p.pages) }
    }
  }
}
