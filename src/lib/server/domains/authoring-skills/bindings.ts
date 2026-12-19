import { m } from '#lib/paraglide/messages.js'
import { isBundledSkill, listBundledSkills, readSkill } from './catalog'
import type { AuthoringBindings, Project, SkillSnapshot } from '../../../types'

function snapshotSkill(skillId: string): SkillSnapshot {
  const skill = readSkill(skillId)
  if (skill.error) throw Error(skill.error)
  const { id, name, description, source, body, hash } = skill
  return { id, name, description, source, body, hash }
}
function archivedSnapshot(bindings: AuthoringBindings | undefined, key?: string, allowPersonal = false) {
  const skill = key ? bindings?.snapshots[key] : undefined
  if (skill?.source === 'repository' && skill.id?.startsWith('repository:')) return skill
  if (allowPersonal && skill?.source === 'personal' && skill.id?.startsWith('personal:')) return skill
}

export function selectedSkill(p: Project, pageId?: string, allowPersonal = false) {
  if (pageId && !p.pages.some((page) => page.id === pageId)) throw Error(m.app_slide_missing())
  const bindings = p.authoringSkills
  const binding = pageId ? bindings?.pages[pageId] : undefined
  const mode = binding?.mode ?? 'inherit'
  const hash = mode === 'none' ? undefined : mode === 'skill' ? binding?.hash : bindings?.defaultHash
  const snapshot = archivedSnapshot(bindings, hash, allowPersonal)
  if (mode === 'skill' && !snapshot) return { mode: 'none', skill: null, diskStatus: undefined }
  let diskStatus: 'current' | 'changed' | 'missing' = 'current'
  if (snapshot) {
    try {
      diskStatus = readSkill(snapshot.id).hash === snapshot.hash ? 'current' : 'changed'
    } catch {
      diskStatus = 'missing'
    }
  }
  return { mode, skill: snapshot ?? null, diskStatus: snapshot ? diskStatus : undefined }
}
function activeSnapshots(p: Project, allowPersonal = false) {
  const bindings = p.authoringSkills
  const active = new Map<string, SkillSnapshot>()
  if (!bindings) return active
  function add(key?: string) {
    const skill = archivedSnapshot(bindings, key, allowPersonal)
    if (key && skill) active.set(key, skill)
  }
  add(bindings.defaultHash)
  for (const binding of Object.values(bindings.pages)) {
    if (binding.mode === 'skill') add(binding.hash)
  }
  return active
}
export function allowedSkills(p: Project, allowPersonal = false) {
  const catalog = listBundledSkills()
  const byId = new Map<string, Pick<SkillSnapshot, 'id' | 'name' | 'description' | 'source'>>()
  for (const { id, name, description, source } of [...catalog, ...activeSnapshots(p, allowPersonal).values()]) {
    byId.set(id, { id, name, description, source })
  }
  return [...byId.values()]
}
export function authorizedSkill(p: Project, skillId: string, allowPersonal = false) {
  const bound = [...activeSnapshots(p, allowPersonal).values()].find((skill) => skill.id === skillId)
  if (bound) return bound
  if (isBundledSkill(skillId)) return snapshotSkill(skillId)
  throw Error(m.app_skill_not_linked())
}

/** Historical project reads may expose legacy metadata without instruction bodies. */
export function publicProject(p: Project, includeLegacySkills = false): Project {
  const { evidence: _evidence, requirementEvidence: _requirementEvidence, authoringSkills: bindings, ...safe } = p
  if (!includeLegacySkills || !bindings) return safe
  const active = activeSnapshots(p)
  const visible: AuthoringBindings = { pages: {}, snapshots: {} }
  for (const [key, skill] of active) visible.snapshots[key] = { ...skill, body: '' }
  if (bindings.defaultHash && active.has(bindings.defaultHash)) visible.defaultHash = bindings.defaultHash
  for (const [id, binding] of Object.entries(bindings.pages)) {
    visible.pages[id] =
      binding.mode === 'skill' && !active.has(binding.hash ?? '') ? { mode: 'none' } : binding
  }
  return { ...safe, authoringSkills: visible }
}
