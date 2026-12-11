import { m } from '#lib/paraglide/messages.js'
import {
  importSkill,
  isBundledSkill,
  listBundledSkills,
  listSkills,
  readSkill,
  parseSkill,
  skillRoot,
  SkillConflict,
  writeSkill,
  type Skill
} from '../domains/authoring-skills/catalog'
import { announceSkillWrite } from '../domains/authoring-skills/changes'
import { allowedSkills, authorizedSkill, selectedSkill } from '../domains/authoring-skills/bindings'
import { readRevision } from '../domains/knowledge/revision-read'
import { db } from '../db'
import { OperationError } from './errors'
import type { FeatureArgs } from '../../commands/features'
import type { Profile } from '../../tools'

export type SkillScope = 'personal' | 'shared'

function sharedIds() {
  return new Set(db().prepare('SELECT id FROM shared_skills').all().map(({ id }) => String(id)))
}

function skillScope(id: string, shared?: Set<string>): SkillScope {
  if (isBundledSkill(id)) return 'shared'
  const entry = shared ? shared.has(id) : db().prepare('SELECT 1 FROM shared_skills WHERE id=?').get(id)
  return entry ? 'shared' : 'personal'
}

function scopedSkill(skill: Skill) {
  return { ...skill, scope: skillScope(skill.id) }
}

function skillSummary({ id, name, description, source }: Skill, shared: Set<string>) {
  return { id, name, description, source, scope: skillScope(id, shared) }
}

function visibleSkills(profile: Profile, shared: Set<string>) {
  if (profile === 'management') return listSkills()
  return [...listBundledSkills(), ...Array.from(shared).flatMap((id) => {
    try {
      return [readSkill(id)]
    } catch {
      return []
    }
  })].sort((a, b) => a.name.localeCompare(b.name))
}

export function listAuthoringSkills(args: FeatureArgs<'list_authoring_skills'>, profile: Profile) {
  const query = args.query?.trim().toLowerCase() ?? ''
  const matches = ({ name, description }: Pick<Skill, 'name' | 'description'>) =>
    `${name} ${description}`.toLowerCase().includes(query)
  if (args.projectId) {
    const snapshot = readRevision(args.projectId, args.atRevision)
    const result = allowedSkills(snapshot.project, profile === 'management').filter(matches)
    snapshot.assertCurrent()
    return result
  }
  if (args.atRevision !== undefined) throw new OperationError(400, 'An archived revision requires projectId.')
  const shared = sharedIds()
  return visibleSkills(profile, shared)
    .filter((skill) => !skill.error && matches(skill))
    .map((skill) => skillSummary(skill, shared))
}

export function getAuthoringSkill(args: FeatureArgs<'get_authoring_skill'>, profile: Profile) {
  if (args.projectId) {
    const snapshot = readRevision(args.projectId, args.atRevision)
    const result = args.skillId
      ? { skill: authorizedSkill(snapshot.project, args.skillId, profile === 'management') }
      : selectedSkill(snapshot.project, args.pageId, profile === 'management')
    snapshot.assertCurrent()
    return result
  }
  if (!args.skillId || args.pageId !== undefined || args.atRevision !== undefined)
    throw new OperationError(400, 'Use skillId for a workspace skill or projectId for an archived assignment.')
  const scope = skillScope(args.skillId)
  if (scope === 'personal' && profile !== 'management')
    throw new OperationError(404, m.app_skill_file_missing())
  const { id, name, description, source, body, hash, error } = readSkill(args.skillId)
  if (error) throw new OperationError(422, error)
  return { skill: { id, name, description, source, body, hash, scope } }
}

export function skillFiles() {
  const shared = sharedIds()
  return { skills: listSkills().map((skill) => skillSummary(skill, shared)) }
}
export function skillFile(args: FeatureArgs<'get_skill_file'>) {
  return scopedSkill(readSkill(args.id))
}
export function createSkillFile(args: FeatureArgs<'create_skill_file'>) {
  const { body, cloneFrom, sourceHash } = args
  if (cloneFrom !== undefined && sourceHash === undefined) throw Error(m.app_duplicate_request_invalid())
  try {
    const result = importSkill({ id: args.id ?? parseSkill(body).id, body, cloneFrom, sourceHash })
    // A newly created file starts personal even if an external deletion left an old sharing entry.
    if (!result.reused) db().prepare('DELETE FROM shared_skills WHERE id=?').run(result.skill.id)
    return { ...result, skill: scopedSkill(result.skill) }
  } catch (e) {
    if (e instanceof SkillConflict) throw new OperationError(409, e.message, { current: scopedSkill(e.current) })
    throw e
  }
}

export function updateSkillFile(args: FeatureArgs<'update_skill_file'>) {
  try {
    return { skill: scopedSkill(writeSkill(args)), reused: false }
  } catch (e) {
    if (e instanceof SkillConflict) throw new OperationError(409, e.message, { current: scopedSkill(e.current) })
    throw e
  }
}

export function setSkillScope({ id, scope, expectedHash }: FeatureArgs<'set_skill_scope'>) {
  const skill = readSkill(id)
  if (isBundledSkill(id)) throw new OperationError(400, m.app_skill_bundled_read_only())
  if (scope === 'shared') {
    if (skill.error) throw new OperationError(422, skill.error)
    if (expectedHash !== skill.hash)
      throw new OperationError(409, m.app_skill_file_changed(), { current: scopedSkill(skill) })
  }
  const update = scope === 'shared'
    ? db().prepare('INSERT OR IGNORE INTO shared_skills VALUES (?)').run(id)
    : db().prepare('DELETE FROM shared_skills WHERE id=?').run(id)
  if (update.changes) announceSkillWrite(skillRoot(), true)
  return { ...skill, scope }
}
