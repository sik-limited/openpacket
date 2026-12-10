import './korean-locale.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { prepareImport } from '../src/lib/server/domains/library/import-pages.ts'
import { archiveImpact, visiblePages } from '../src/lib/domains/library/model/archive.ts'

test('import isolates missing and outside resources while deduplicating bytes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'portfolio-import-')), root = join(dir, 'root')
  try {
    mkdirSync(root); writeFileSync(join(root, 'image.png'), Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 1)); writeFileSync(join(dir, 'secret.png'), 'secret')
    writeFileSync(join(root, 'good.html'), '<style>.a{background:url(image.png)}</style><section class="slide"><img src="image.png"></section><section class="slide">둘</section>')
    writeFileSync(join(root, 'missing.html'), '<img src="missing.png">')
    writeFileSync(join(root, 'escape.html'), '<img src="../secret.png">')
    symlinkSync(join(dir, 'secret.png'), join(root, 'linked.png')); writeFileSync(join(root, 'link.html'), '<img src="linked.png">')
    const result = prepareImport({ root, files:[{path:'good.html', selector:'.slide'}, {path:'missing.html'}, {path:'escape.html'}, {path:'link.html'}] })
    assert.equal(result.valid, false); assert.equal(result.expectedCount, 2); assert.equal(result.failures.length, 3)
    assert.equal(result.assets.length, 1); assert.ok(result.pages[0].html.includes('asset://' + result.assets[0].hash))
    assert.match(result.failures[0].message, /누락/); assert.match(result.failures[1].message, /범위 밖/); assert.match(result.failures[2].message, /범위 밖|심볼릭/)
    assert.equal(prepareImport({ root, files:[{path:'good.html'}] }).valid, true)
  } finally { rmSync(dir, { recursive:true, force:true }) }
})
test('external resources and scripts fail closed', () => {
  const root = mkdtempSync(join(tmpdir(), 'portfolio-import-'))
  try {
    for (const [name, html] of Object.entries({ remote:'<img src="https://example.com/a">', script:'<script>fetch("/secret")</script>', css:'<style>@import "https://example.com/x.css";</style>' })) writeFileSync(join(root, name + '.html'), html)
    const result = prepareImport({ root, files:['remote','script','css'].map((name) => ({path:name+'.html'})) })
    assert.equal(result.valid, false); assert.equal(result.pages.length, 0); assert.equal(result.failures.length, 3)
  } finally { rmSync(root, { recursive:true, force:true }) }
})
test('archive impact preserves all presentation references and filters only discovery', () => {
  const project = { order:['a','b'], baseOrder:['a'], activeGroupId:'s1', slideGroups:[{id:'s1',name:'회사 A',order:['a','b']},{id:'s2',name:'회사 B',order:['a']}] }
  const before = JSON.stringify(project)
  assert.deepEqual(archiveImpact(project, 'a').map((s) => s.name), ['기본 그룹','회사 A','회사 B'])
  assert.equal(JSON.stringify(project), before)
  assert.deepEqual(visiblePages([{id:'a',archived:true},{id:'b'}]).map((p) => p.id), ['b'])
  assert.equal(visiblePages([{id:'a',archived:true}], true).length, 1)
})
