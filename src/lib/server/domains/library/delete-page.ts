import { m } from '#lib/paraglide/messages.js'
import type { Project, OrderRules } from '../../../types'
import { validateOrder } from '../../../domains/sequences/constraints.ts'
import { enforceDependencies } from '../../../domains/sequences/dependencies.ts'
import { closeDetachedGap } from '../../../domains/board/model/group-transfer.ts'

// Remove only current references. Saved revisions, source versions, submitted
// files and the assets they reference remain available to undo and restore.
// Several slides leave in one edit. Orders are checked once, as they will be
// after the whole batch, so deleting a slide together with the slides that
// require it is allowed. A saved group left with no slides is deleted in the
// same edit, so one undo restores the slides and the group together.
// Returns the titles of the deleted slides in input order.
export function deletePages(p: Project, ids: string[]) {
  const targets = new Set(ids)
  if (!ids.length) throw Error(m.app_library_slide_missing())
  if (targets.size !== ids.length) throw Error(m.app_db_slide_duplicated())
  const pages = ids.map((id) => {
    const page = p.pages.find((c) => c.id === id)
    if (!page) throw Error(m.app_library_slide_missing())
    return page
  })
  const without = (list: string[]) => list.filter((key) => !targets.has(key))
  function remaining(list: string[], name: string, rules?: OrderRules, removable = false) {
    if (!list.some((key) => targets.has(key))) return list
    const order = without(list)
    if (!order.length && removable) return order
    if (!order.length) throw Error(m.app_library_group_minimum({ name }))
    validateOrder(p, order, rules)
    enforceDependencies(p, order, rules)
    return order
  }
  function forget(rules?: OrderRules) {
    if (rules) rules.excluded = without(rules.excluded)
  }
  const base = remaining(p.baseOrder ?? p.order, m.app_library_default_group_name(), p.defaultRules)
  const orders = p.slideGroups.map((group) => remaining(group.order, group.name, group.rules, true))
  const emptied = new Set(
    p.slideGroups.filter((group, i) => group.order.length && !orders[i].length).map((group) => group.id)
  )
  const compositions = (p.compositions ?? []).map((item) => {
    const groupIds = item.groupIds.filter((id) => !emptied.has(id))
    const pageIds = item.pageIds && remaining(item.pageIds, item.name)
    // A submission built only from deleted groups would be left with nothing to submit.
    if (!groupIds.length && !pageIds) throw Error(m.app_library_group_minimum({ name: item.name }))
    return { groupIds, pageIds }
  })
  // Close board gaps one slide at a time, exactly as consecutive single
  // deletes would. Resolve ownership before changing any order: deleting a
  // shared junction must never pull one branch's cards into another branch's slots.
  for (const page of pages) {
    const owners = p.slideGroups.filter((group) => group.order.includes(page.id))
    if (owners.length === 1 && !emptied.has(owners[0].id)) {
      const owner = owners[0]
      closeDetachedGap(
        { ...p, activeGroupId: owner.id },
        page,
        owner.order.filter((key) => key !== page.id)
      )
    }
    for (const group of p.slideGroups) group.order = group.order.filter((key) => key !== page.id)
    p.pages = p.pages.filter((c) => c.id !== page.id)
  }
  forget(p.defaultRules)
  for (const [i, group] of p.slideGroups.entries()) {
    group.order = orders[i]
    if (group.id === p.activeGroupId) p.order = group.order.slice()
    if (group.overrides) for (const id of ids) delete group.overrides[id]
    forget(group.rules)
  }
  if (p.activeGroupId) p.baseOrder = base
  else p.order = base
  if (p.activeGroupId && emptied.has(p.activeGroupId)) {
    p.order = base
    delete p.activeGroupId
    delete p.baseOrder
  }
  if (emptied.size) {
    p.slideGroups = p.slideGroups.filter((group) => !emptied.has(group.id))
    for (const group of p.slideGroups) {
      if (!group.nextGroupIds) continue
      group.nextGroupIds = group.nextGroupIds.filter((id) => !emptied.has(id))
      if (!group.nextGroupIds.length) delete group.nextGroupIds
    }
  }
  if (p.coverPageId && targets.has(p.coverPageId)) delete p.coverPageId
  for (const id of ids) {
    if (p.defaultOverrides) delete p.defaultOverrides[id]
    if (p.authoringSkills) delete p.authoringSkills.pages[id]
    if (p.dependencies) delete p.dependencies[id]
  }
  for (const [i, item] of (p.compositions ?? []).entries()) {
    const { groupIds, pageIds } = compositions[i]
    item.groupIds = groupIds
    if (pageIds) item.pageIds = pageIds
  }
  if (p.stacks)
    p.stacks = p.stacks
      .map((s) => ({ ...s, pageIds: without(s.pageIds) }))
      .filter((s) => s.pageIds.length > 1)
  if (p.dependencies)
    for (const links of Object.values(p.dependencies)) {
      links.requires = without(links.requires)
      links.companions = without(links.companions)
    }
  if (p.evidence) {
    p.evidence = p.evidence.filter((e) => !targets.has(e.source.pageId))
    const keep = new Set(p.evidence.map((e) => e.id))
    for (const [key, links] of Object.entries(p.requirementEvidence ?? {}))
      p.requirementEvidence![key] = links.filter((link) => keep.has(link.evidenceId))
  }
  return pages.map((page) => page.title)
}
