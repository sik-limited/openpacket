import { announceSkillWrite } from './changes.ts'
import { m } from '#lib/paraglide/messages.js'
import { createHash, randomUUID } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { isMap, isScalar, parseDocument } from 'yaml'
import { workspaceDirectory } from '../../workspace.ts'

export type Skill = {
  id: string
  name: string
  description: string
  source: 'repository'
  body: string
  hash: string
  error?: string
  readOnly?: true
  missingReferences: string[]
}
const validName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const bundledIds = new Set(['repository:portfolio-case-study'])

export function isBundledSkill(id: string) {
  return bundledIds.has(id)
}

function checkPath(path: string) {
  if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error(m.app_skill_path_symlink())
  return path
}

function readableSkillFile(path: string) {
  const file = lstatSync(path, { throwIfNoEntry: false })
  return file?.isFile() && file.nlink === 1
}

export function skillRoot() {
  return checkPath(join(checkPath(workspaceDirectory()), 'skills'))
}

export function ensureSkillRoot() {
  const root = skillRoot()
  mkdirSync(root, { recursive: true })
  return skillRoot()
}

function bundledRoot() {
  const agents = checkPath(join(process.cwd(), '.agents'))
  return checkPath(join(agents, 'skills'))
}

function location(id: string) {
  const name = id.startsWith('repository:') ? id.slice('repository:'.length) : ''
  if (name.length > 64 || !validName.test(name)) throw Error(m.app_skill_invalid_id())
  const root = isBundledSkill(id) ? bundledRoot() : skillRoot()
  const folder = checkPath(join(root, name))
  const file = checkPath(join(folder, 'SKILL.md'))
  return { name, root, folder, file }
}

function writableLocation(id: string) {
  if (isBundledSkill(id)) throw Error(m.app_skill_bundled_read_only())
  return location(id)
}

export function parseSkill(raw: string, folder?: string): Skill {
  let name = folder ?? '',
    description = '',
    error: string | undefined
  const opening = /^\uFEFF?---[ \t]*\r?\n/.exec(raw)
  if (!opening) error = m.app_skill_metadata_missing()
  else {
    const rest = raw.slice(opening[0].length)
    const closing = /^---[ \t]*\r?$/m.exec(rest)
    if (!closing) error = m.app_skill_metadata_unclosed()
    else {
      try {
        // Inspect scalar nodes directly: aliases and custom object construction are never resolved.
        const doc = parseDocument(rest.slice(0, closing.index), { uniqueKeys: true, strict: true })
        if (doc.errors.length || doc.warnings.length) throw Error(m.app_skill_yaml_syntax())
        if (!isMap(doc.contents)) throw Error(m.app_skill_metadata_mapping())
        const nameNode = doc.get('name', true),
          descriptionNode = doc.get('description', true)
        if (!isScalar(nameNode) || typeof nameNode.value !== 'string' || !nameNode.value.trim())
          throw Error(m.app_skill_name_string())
        if (
          !isScalar(descriptionNode) ||
          typeof descriptionNode.value !== 'string' ||
          !descriptionNode.value.trim()
        )
          throw Error(m.app_skill_description_string())
        name = nameNode.value
        description = descriptionNode.value.trim()
        if ((folder && name !== folder) || name.length > 64 || !validName.test(name))
          throw Error(m.app_skill_name_format())
        if (description.length > 1024) throw Error(m.app_skill_description_length())
      } catch (e) {
        error = e instanceof Error ? e.message : m.app_skill_yaml_syntax()
      }
    }
  }
  const references = [...raw.matchAll(/\]\((?!https?:|#|mailto:|\/)([^)\s]+)(?:\s+[^)]*)?\)/g)]
    .map((m) => m[1].split('#')[0])
    .filter(Boolean)
  const id = `repository:${folder ?? name}`
  if (!folder && error) throw Error(error)
  const folderPath = location(id).folder
  const missingReferences = references.filter((ref) => {
    const path = resolve(folderPath, ref)
    if (!path.startsWith(folderPath + sep)) return true
    let component = folderPath
    for (const segment of relative(folderPath, path).split(sep)) {
      component = join(component, segment)
      const entry = lstatSync(component, { throwIfNoEntry: false })
      if (!entry || entry.isSymbolicLink() || (entry.isFile() && entry.nlink !== 1)) return true
    }
    return false
  })
  return {
    id,
    name,
    description,
    source: 'repository',
    body: raw,
    hash: createHash('sha256').update(raw).digest('hex'),
    ...(error ? { error } : {}),
    ...(isBundledSkill(id) ? { readOnly: true as const } : {}),
    missingReferences
  }
}
export function readSkill(id: string): Skill {
  const l = location(id)
  if (!readableSkillFile(l.file)) throw Error(m.app_skill_file_missing())
  return parseSkill(readFileSync(l.file, 'utf8'), l.name)
}

export function listBundledSkills() {
  const skills: Skill[] = []
  for (const id of bundledIds) {
    const locationForSkill = location(id)
    if (readableSkillFile(locationForSkill.file)) skills.push(readSkill(id))
  }
  return skills
}

export function listSkills(): Skill[] {
  const found = listBundledSkills()
  const root = skillRoot()
  if (!existsSync(root)) return found
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !validName.test(entry.name)) continue
    const id = `repository:${entry.name}`
    if (isBundledSkill(id)) continue
    if (!readableSkillFile(join(root, entry.name, 'SKILL.md'))) continue
    try {
      found.push(readSkill(id))
    } catch (e) {
      found.push({
        id,
        name: entry.name,
        description: '',
        source: 'repository',
        body: '',
        hash: '',
        error: String(e),
        missingReferences: []
      })
    }
  }
  return found.sort((a, b) => a.name.localeCompare(b.name))
}
export class SkillConflict extends Error {
  current: Skill
  constructor(current: Skill) {
    super(m.app_skill_file_changed())
    this.current = current
  }
}
export function writeSkill(input: {
  id: string
  body: string
  expectedHash?: string
  create?: boolean
}): Skill {
  const l = writableLocation(input.id)
  if (input.body.length > 1000000) throw Error(m.app_skill_file_size())
  const parsed = parseSkill(input.body, l.name)
  if (parsed.error || !parsed.description || parsed.name !== l.name)
    throw Error(parsed.error || m.app_skill_fields_required())
  if (existsSync(l.file)) {
    const current = readSkill(input.id)
    if (input.create || !input.expectedHash || current.hash !== input.expectedHash)
      throw new SkillConflict(current)
  } else if (!input.create) throw Error(m.app_skill_file_missing())
  mkdirSync(l.folder, { recursive: true })
  writableLocation(input.id)
  const tmp = join(l.folder, `.SKILL.${randomUUID()}.tmp`)
  try {
    writeFileSync(tmp, input.body, { encoding: 'utf8', flag: 'wx' })
    renameSync(tmp, l.file)
    announceSkillWrite(l.root)
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp)
  }
  return readSkill(input.id)
}

/** Copy supporting files without following links outside the original skill. */
function copyReferences(from: string, to: string, top = true) {
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (top && entry.name === 'SKILL.md') continue
    const source = join(from, entry.name),
      target = join(to, entry.name)
    const current = lstatSync(source)
    if (current.isSymbolicLink()) throw Error(m.app_skill_reference_symlink())
    if (current.isDirectory()) {
      mkdirSync(target)
      copyReferences(source, target, false)
    } else if (current.isFile()) {
      if (current.nlink !== 1) throw Error(m.app_skill_file_missing())
      copyFileSync(source, target)
    }
  }
}
/** Reuse only byte-identical standalone imports; a clone also needs its reference files. */
export function importSkill(input: { id: string; body: string; cloneFrom?: string; sourceHash?: string }): {
  skill: Skill
  reused: boolean
} {
  const dest = writableLocation(input.id)
  if (!input.cloneFrom) {
    const existing = listSkills().find((skill) => !skill.error && skill.body === input.body)
    if (existing) return { skill: existing, reused: true }
    return { skill: writeSkill({ id: input.id, body: input.body, create: true }), reused: false }
  }
  const source = location(input.cloneFrom),
    current = readSkill(input.cloneFrom)
  if (!input.sourceHash || current.hash !== input.sourceHash) throw new SkillConflict(current)
  const parsed = parseSkill(input.body, dest.name)
  if (input.body.length > 1000000 || parsed.error || !parsed.description || parsed.name !== dest.name)
    throw Error(parsed.error || m.app_skill_fields_required())
  if (existsSync(dest.folder)) throw Error(m.app_skill_folder_exists())
  mkdirSync(dest.root, { recursive: true })
  const temp = join(dest.root, `.skill-copy-${randomUUID()}`)
  try {
    mkdirSync(temp)
    copyReferences(source.folder, temp)
    writeFileSync(join(temp, 'SKILL.md'), input.body, { encoding: 'utf8', flag: 'wx' })
    // Re-check the source after copying so an external edit cannot silently change the copied version.
    const latest = readSkill(input.cloneFrom)
    if (latest.hash !== input.sourceHash) throw new SkillConflict(latest)
    if (existsSync(dest.folder)) throw Error(m.app_skill_folder_exists())
    renameSync(temp, dest.folder)
    announceSkillWrite(dest.root)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
  return { skill: readSkill(input.id), reused: false }
}
