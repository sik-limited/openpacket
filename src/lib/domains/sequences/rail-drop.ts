import { m } from '#lib/paraglide/messages.js'
import type { Project } from '../../types'
import type { SortTarget } from '../../ui/vertical-sort.svelte'
import { detachGroupPage, transferGroupPage, type GroupDrop } from '../board/model/group-transfer'
import { assertGroupOrder, followOrder } from './group-order'
import { validateOrder } from './constraints'
import { enforceDependencies } from './dependencies'

export type RailEdit = { draft: Project; pageId: string } & (
  | { name: 'transfer_group_page'; args: GroupDrop }
  | { name: 'detach_page'; args: { pageId: string; groupId?: string } }
  | { name: 'set_order'; args: { order: string[]; followOrder: true } }
)

// A gap at a section boundary has two meanings. The frame underneath
// the pointer decides whether to insert at the edge or leave the group.
export function railDrop(
  p: Project,
  { id, gap, to, zone, outside }: SortTarget,
  sourceZone?: string
): RailEdit | undefined {
  const from = p.order.indexOf(id)
  const owners = p.slideGroups.filter((g) => g.order.includes(id))
  const source = owners[0]
  const destination = p.slideGroups.find((g) => g.id === zone)
  const crossing = sourceZone !== zone || outside
  if (crossing && owners.length > 1) throw Error(m.app_shared_slide())
  if (crossing && p.stacks?.some((s) => s.pageIds.includes(id))) throw Error(m.app_unstack_first())
  if (crossing && p.pages.find((c) => c.id === id)?.locked) throw Error(m.app_slide_locked())
  if (destination && destination.id !== sourceZone) {
    // In the default order the same group can be interleaved with other
    // branches. Anchor the drop to its actual neighbour in the saved order.
    const after = destination.order.indexOf(p.order[gap])
    const before = destination.order.indexOf(p.order[gap - 1])
    const index = destination.emptySlot?.index ?? (p.activeGroupId ? gap : before >= 0 ? before + 1 : after)
    const args = { pageId: id, targetGroupId: destination.id, index }
    return { name: 'transfer_group_page', args, draft: transferGroupPage(p, args), pageId: id }
  }
  if (!destination && (sourceZone || outside)) {
    if (from < 0) return
    const args = { pageId: id, groupId: source?.id }
    return { name: 'detach_page', args, draft: detachGroupPage(p, id, undefined, args.groupId), pageId: id }
  }
  if (from < 0 || from === to || to < 0 || to >= p.order.length) return
  if (owners.length > 1 && !sourceZone) throw Error(m.app_shared_slide())
  const order = p.order.slice()
  order.splice(from, 1)
  order.splice(to, 0, id)
  assertGroupOrder(p, order)
  const rules = p.activeGroupId ? p.slideGroups.find((g) => g.id === p.activeGroupId)?.rules : p.defaultRules
  validateOrder(p, order, rules)
  enforceDependencies(p, order, rules)
  const draft = { ...p, pages: p.pages.map((c) => ({ ...c })) }
  followOrder(draft, order)
  draft.order = order
  draft.slideGroups = p.slideGroups.map((g) => (g.id === p.activeGroupId ? { ...g, order } : g))
  return { name: 'set_order', args: { order, followOrder: true }, draft, pageId: id }
}
