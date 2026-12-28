import ELK from 'elkjs/lib/elk.bundled.js'
import { readProject } from '../db'
import { Conflict } from './errors'
import { m } from '#lib/paraglide/messages.js'
import { elkLayout, layoutScope, selectionLayoutScope } from '../../domains/board/model/elk-layout'
import { sameGroupMembership, selectionPositions } from '../../domains/board/model/selection-layout'
import type { FeatureArgs } from '../../commands/features'

export async function planBoardLayout(args: FeatureArgs<'plan_board_layout'>) {
  const project = readProject(args.projectId)
  if (project.revision !== args.revision) throw new Conflict(m.app_db_new_changes(), project.revision)
  const selected = new Set(args.pageIds ?? project.pages.map((page) => page.id))
  if (selected.size !== (args.pageIds?.length ?? selected.size)) throw Error('Duplicate page ID')
  if ([...selected].some((id) => !project.pages.some((page) => page.id === id)))
    throw Error(m.app_slide_missing())
  let positions
  if (args.action === 'auto') {
    const scope = args.pageIds ? selectionLayoutScope(project, selected) : layoutScope(project, selected)
    if (!scope) return { revision: project.revision, positions: [] }
    const engine = new ELK()
    positions = await elkLayout(engine, scope, {
      mode: args.mode ?? 'right',
      gap: args.gap ?? 72,
      wrapEvery: args.wrapEvery ?? 0
    })
  } else {
    const stacks = (project.stacks ?? []).filter((stack) => stack.collapsed)
    for (const stack of stacks)
      if (stack.pageIds.some((id) => selected.has(id))) for (const id of stack.pageIds) selected.add(id)
    if (args.pageIds && !sameGroupMembership(project.slideGroups, selected))
      return { revision: project.revision, positions: [] }
    const cards = project.pages.filter((page) => selected.has(page.id))
    positions = selectionPositions(cards, stacks, args.action, project)
  }
  const current = readProject(args.projectId)
  if (current.revision !== args.revision) throw new Conflict(m.app_db_new_changes(), current.revision)
  return { revision: args.revision, positions }
}
