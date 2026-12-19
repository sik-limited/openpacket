import { m } from '#lib/paraglide/messages.js'
import type { OrderRules, Project } from '../../types'

export function validateOrder(p: Project, order: string[], rules?: OrderRules) {
  if (!rules) return
  const known = new Set(p.pages.map((page) => page.id))
  const unique = (ids: string[], name: string) => {
    if (new Set(ids).size !== ids.length) throw Error(m.app_rule_duplicate({ rule: name }))
    for (const id of ids) if (!known.has(id)) throw Error(m.app_rule_unknown({ rule: name, id }))
  }
  unique(rules.required, m.app_rule_required())
  unique(rules.excluded, m.app_rule_excluded())
  unique(
    rules.fixed.map((item) => item.pageId),
    m.app_rule_fixed()
  )
  const excluded = new Set(rules.excluded)
  const positions = new Set<number>()
  for (const id of rules.required) {
    if (excluded.has(id)) throw Error(m.app_rule_contradiction({ id }))
    if (!order.includes(id)) throw Error(m.app_rule_required_missing({ id }))
  }
  for (const id of rules.excluded) if (order.includes(id)) throw Error(m.app_rule_excluded_present({ id }))
  for (const fixed of rules.fixed) {
    if (excluded.has(fixed.pageId)) throw Error(m.app_rule_fixed_excluded({ id: fixed.pageId }))
    if (positions.has(fixed.position))
      throw Error(m.app_rule_position_taken({ position: fixed.position + 1 }))
    positions.add(fixed.position)
    if (order[fixed.position] !== fixed.pageId)
      throw Error(m.app_rule_position({ id: fixed.pageId, position: fixed.position + 1 }))
  }
}
