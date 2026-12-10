import './korean-locale.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { importSkill, listSkills, readSkill, skillRoot, writeSkill, SkillConflict } from '../src/lib/server/domains/authoring-skills/catalog.ts'

test('catalog isolates invalid skills, preserves text, and detects external changes', () => {
  const temp = mkdtempSync(join(tmpdir(), 'skills-')), oldCwd = process.cwd(), oldRoot = process.env.OPENPACKET_DATA
  try {
    process.chdir(temp); process.env.OPENPACKET_DATA = join(temp, 'data')
    const root = skillRoot()
    const original = '---\nname: case-study\ndescription: 한글 설명\ncustom: value\n---\n\n```html\n<p>안녕</p>\n```\n'
    const created = writeSkill({ id:'repository:case-study', body:original, create:true })
    assert.equal(readSkill(created.id).body, original)
    const bad = join(root, 'broken'); mkdirSync(bad, { recursive:true }); writeFileSync(join(bad, 'SKILL.md'), '---\nname: broken\n')
    assert.equal(listSkills().length, 2); assert.ok(readSkill('repository:broken').error)
    writeFileSync(join(root, 'case-study/SKILL.md'), original + 'external\n')
    assert.throws(() => writeSkill({ id:created.id, body:original + 'mine', expectedHash:created.hash }), SkillConflict)
    assert.match(readFileSync(join(root, 'case-study/SKILL.md'), 'utf8'), /external/)
    assert.throws(() => readSkill('personal:../../secret'))
    const copy = original.replace('name: case-study', 'name: my-copy')
    const personal = join(temp, 'home/.agents/skills/my-copy')
    mkdirSync(personal, { recursive:true })
    writeFileSync(join(personal, 'SKILL.md'), copy)
    symlinkSync(personal, join(root, 'linked'), 'dir')
    assert.equal(listSkills().length, 2)
    assert.throws(() => readSkill('personal:my-copy'))
    assert.throws(() => readSkill('repository:linked'))
    assert.throws(() => writeSkill({ id:'personal:my-copy', body:copy, create:true }))
    assert.throws(() => importSkill({ id:'personal:my-copy', body:original }))
    assert.throws(() => importSkill({ id:'repository:copy', body:copy, cloneFrom:'personal:my-copy' }))
    assert.equal(readFileSync(join(personal,'SKILL.md'),'utf8'), copy)
    assert.match(readSkill(created.id).body, /external/)
  } finally { process.chdir(oldCwd); if (oldRoot === undefined) delete process.env.OPENPACKET_DATA; else process.env.OPENPACKET_DATA = oldRoot; rmSync(temp, { recursive:true, force:true }) }
})

test('clone copies references and import reuses identical skill without overwriting', () => {
  const temp = mkdtempSync(join(tmpdir(), 'skills-copy-')), oldCwd = process.cwd(), oldRoot = process.env.OPENPACKET_DATA
  try {
    process.chdir(temp); process.env.OPENPACKET_DATA = join(temp, 'data')
    const root = skillRoot()
    const original = '---\nname: example\ndescription: 참조 포함\n---\n\n[자료](references/guide.md)\n'
    const source = writeSkill({ id:'repository:example', body:original, create:true })
    const refs = join(root, 'example/references'); mkdirSync(refs); writeFileSync(join(refs, 'guide.md'), '근거 자료')
    const copied = importSkill({ id:'repository:example-copy', body:original.replace('name: example', 'name: example-copy'), cloneFrom:source.id, sourceHash:source.hash })
    assert.equal(copied.reused, false); assert.deepEqual(copied.skill.missingReferences, [])
    assert.equal(readFileSync(join(root, 'example-copy/references/guide.md'), 'utf8'), '근거 자료')
    assert.equal(importSkill({ id:'repository:another', body:original }).skill.id, source.id)
    assert.throws(() => importSkill({ id:'repository:example-copy', body:copied.skill.body, cloneFrom:source.id, sourceHash:source.hash }), /같은 이름/)
    writeFileSync(join(root, 'example/SKILL.md'), original + 'changed')
    assert.throws(() => importSkill({ id:'repository:stale', body:original.replace('name: example', 'name: stale'), cloneFrom:source.id, sourceHash:source.hash }), SkillConflict)
  } finally { process.chdir(oldCwd); if (oldRoot === undefined) delete process.env.OPENPACKET_DATA; else process.env.OPENPACKET_DATA = oldRoot; rmSync(temp, { recursive:true, force:true }) }
})
