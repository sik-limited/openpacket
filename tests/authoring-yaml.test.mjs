import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { listSkills, parseSkill, readSkill, skillRoot, writeSkill, SkillConflict } from '../src/lib/server/domains/authoring-skills/catalog.ts'

test('YAML multiline, quoting, unknown metadata and markdown survive byte-for-byte',()=>{
  const dir=mkdtempSync(join(tmpdir(),'yaml-skill-')), previous=process.cwd(), oldRoot=process.env.OPENPACKET_DATA
  try {
    process.chdir(dir);process.env.OPENPACKET_DATA=join(dir,'data')
    const file=join(skillRoot(),'case-study/SKILL.md')
    const raw='---\r\nname: "case-study"\r\ndescription: >-\r\n  결과를 먼저 쓰고\r\n  근거를 정확히 남깁니다.\r\nmetadata:\r\n  author: "홍길동: 팀"\r\n  extras: [하나, 둘]\r\nunknown-field: |\r\n  본문 외 메타데이터\r\n---\r\n\r\n# 사례\r\n\r\n```yaml\r\nname: 내부 코드\r\n```\r\n'
    const saved=writeSkill({id:'repository:case-study',body:raw,create:true})
    assert.equal(saved.name,'case-study');assert.equal(saved.description,'결과를 먼저 쓰고 근거를 정확히 남깁니다.');assert.equal(saved.body,raw)
    assert.equal(readFileSync(file,'utf8'),raw)
    const next=raw.replace('결과를 먼저','성과를 먼저');writeFileSync(file,next)
    assert.throws(()=>writeSkill({id:saved.id,body:raw+'내 수정',expectedHash:saved.hash}),SkillConflict)
    assert.equal(readSkill(saved.id).body,next)
    const literal=parseSkill('---\nname: literal\ndescription: |\n  첫 줄\n  둘째 줄\n---\n본문\n','literal')
    assert.equal(literal.description,'첫 줄\n둘째 줄');assert.equal(literal.error,undefined)
  } finally {process.chdir(previous);if(oldRoot===undefined)delete process.env.OPENPACKET_DATA;else process.env.OPENPACKET_DATA=oldRoot;rmSync(dir,{recursive:true,force:true})}
})
test('invalid or absent frontmatter stays editable but cannot block a valid catalog entry',()=>{
  const dir=mkdtempSync(join(tmpdir(),'yaml-bad-')),previous=process.cwd(),oldRoot=process.env.OPENPACKET_DATA
  try {
    process.chdir(dir);process.env.OPENPACKET_DATA=join(dir,'data');const root=skillRoot()
    const files={good:'---\nname: good\ndescription: "콜론: 설명"\nunknown: {x: true}\n---\n\n본문',empty:'',missing:'# 원문만 있음\n',broken:'---\nname: broken\ndescription: [not closed\n---\n본문',duplicate:'---\nname: duplicate\ndescription: a\ndescription: b\n---\n',wrong:'---\nname: wrong\ndescription: [one, two]\n---\n'}
    for(const [name,body] of Object.entries(files)){const folder=join(root,name);mkdirSync(folder,{recursive:true});writeFileSync(join(folder,'SKILL.md'),body)}
    const all=listSkills();assert.equal(all.length,6);assert.equal(all.find(s=>s.id==='repository:good').description,'콜론: 설명');assert.equal(all.find(s=>s.id==='repository:good').error,undefined)
    for(const name of ['empty','missing','broken','duplicate','wrong']){const skill=all.find(s=>s.id===`repository:${name}`);assert.ok(skill.error,name);assert.equal(skill.body,files[name]);assert.throws(()=>writeSkill({id:skill.id,body:skill.body,expectedHash:skill.hash}))}
    const without=readSkill('repository:missing');assert.equal(without.name,'missing');assert.equal(without.body,files.missing)
    const fixed='---\nname: missing\ndescription: 수정한 설명\n---\n\n'+without.body
    assert.equal(writeSkill({id:without.id,body:fixed,expectedHash:without.hash}).body,fixed)
  } finally {process.chdir(previous);if(oldRoot===undefined)delete process.env.OPENPACKET_DATA;else process.env.OPENPACKET_DATA=oldRoot;rmSync(dir,{recursive:true,force:true})}
})
test('rejects unsafe aliases, nonstring values, and oversized specification fields',()=>{
  for(const yaml of [
    'name: aliased\ndescription: &desc hello\nextra: *desc\nname: aliased',
    'name: aliased\ndescription: &desc hello\nother: ok\n',
    'name: aliased\ndescription: 42',
    'name: aliased\ndescription: '+ 'x'.repeat(1025)
  ]) {
    const skill=parseSkill(`---\n${yaml}\n---\nbody`,'aliased')
    if(yaml.includes('&desc hello\nother')) assert.equal(skill.error,undefined)
    else assert.ok(skill.error)
  }
  const aliased=parseSkill('---\nname: aliased\ndescription: *other\nother: &other hello\n---\n','aliased');assert.ok(aliased.error)
})
