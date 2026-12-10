import { m } from '#lib/paraglide/messages.js'
import {
  importSkill,
  listSkills,
  readSkill,
  parseSkill,
  SkillConflict,
  writeSkill
} from '../domains/authoring-skills/catalog'
import { OperationError } from './errors'
import type { FeatureArgs } from '../../commands/features'
export function skillFiles() {
  return {
    skills: listSkills().map(({ id, name, description, source }) => ({ id, name, description, source }))
  }
}
export function skillFile(args: FeatureArgs<'get_skill_file'>) {
  return readSkill(args.id)
}
export function createSkillFile(args: FeatureArgs<'create_skill_file'>) {
  const { body, cloneFrom, sourceHash } = args
  if (cloneFrom !== undefined && sourceHash === undefined) throw Error(m.app_duplicate_request_invalid())
  try {
    return importSkill({ id: args.id ?? parseSkill(body).id, body, cloneFrom, sourceHash })
  } catch (e) {
    if (e instanceof SkillConflict) throw new OperationError(409, e.message, { current: e.current })
    throw e
  }
}

export function updateSkillFile(args: FeatureArgs<'update_skill_file'>) {
  try {
    return { skill: writeSkill(args), reused: false }
  } catch (e) {
    if (e instanceof SkillConflict) throw new OperationError(409, e.message, { current: e.current })
    throw e
  }
}
