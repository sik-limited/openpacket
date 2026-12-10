import { m } from '#lib/paraglide/messages.js'
import type { Project, OrderRules } from '../../../types'
import { validateOrder } from '../../../domains/sequences/constraints.ts'
import { enforceDependencies } from '../../../domains/sequences/dependencies.ts'
import { closeDetachedGap } from '../../../domains/board/model/group-transfer.ts'

// Remove only current references. Saved revisions, source versions, submitted
// files and the assets they reference remain available to undo and restore.
export function deletePage(p: Project, id: string) {
  const page = p.pages.find((c) => c.id === id)
  if (!page) throw Error(m.app_library_slide_missing())
  const without = (ids: string[]) => ids.filter((key) => key !== id)
  function remaining(ids: string[], name: string, rules?: OrderRules) {
    if (!ids.includes(id)) return ids
    const order = without(ids)
    if (!order.length) throw Error(m.app_library_group_minimum({ name }))
    validateOrder(p, order, rules)
    enforceDependencies(p, order, rules)
    return order
  }
  function forget(rules?: OrderRules) {
    if (rules) rules.excluded = without(rules.excluded)
  }
  const base = remaining(p.baseOrder ?? p.order, m.app_library_default_group_name(), p.defaultRules)
  const orders = p.slideGroups.map((group) => remaining(group.order, group.name, group.rules))
  // Resolve ownership before changing any order. Deleting a shared junction
  // must never pull one branch's cards into another branch's slots.
  const owners = p.slideGroups.filter((group) => group.order.includes(id))
  if (owners.length === 1) {
    const owner = owners[0]
    closeDetachedGap({ ...p, activeGroupId: owner.id }, page, without(owner.order))
  }
  forget(p.defaultRules)
  for (const [i, group] of p.slideGroups.entries()) {
    group.order = orders[i]
    if (group.id === p.activeGroupId) p.order = group.order.slice()
    if (group.overrides) delete group.overrides[id]
    forget(group.rules)
  }
  if (p.activeGroupId) p.baseOrder = base
  else p.order = base
  if (p.coverPageId === id) delete p.coverPageId
  if (p.defaultOverrides) delete p.defaultOverrides[id]
  if (p.authoringSkills) delete p.authoringSkills.pages[id]
  if (p.stacks)
    p.stacks = p.stacks
      .map((s) => ({ ...s, pageIds: without(s.pageIds) }))
      .filter((s) => s.pageIds.length > 1)
  if (p.dependencies) {
    delete p.dependencies[id]
    for (const links of Object.values(p.dependencies)) {
      links.requires = without(links.requires)
      links.companions = without(links.companions)
    }
  }
  if (p.evidence) {
    p.evidence = p.evidence.filter((e) => e.source.pageId !== id)
    const keep = new Set(p.evidence.map((e) => e.id))
    for (const [key, links] of Object.entries(p.requirementEvidence ?? {}))
      p.requirementEvidence![key] = links.filter((link) => keep.has(link.evidenceId))
  }
  p.pages = p.pages.filter((c) => c.id !== id)
  return page.title
}
