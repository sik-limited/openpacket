import test from 'node:test'
import assert from 'node:assert/strict'
import { compareClaims } from '../src/lib/domains/review/consistency.ts'
import { sourceImpact, commonValueImpact } from '../src/lib/domains/review/impact.ts'

test('compares only known matching context and preserves original text', () => {
  const first = { id:'a', caseId:'case', pageId:'a', original:'전환율 12%', metric:'전환율', target:'가입', period:'2024', baseline:'작년', value:12, unit:'%' }
  const second = { ...first, id:'b', pageId:'b', original:'전환율 21%', value:21 }
  assert.equal(compareClaims([first,second])[0].kind,'conflict')
  assert.equal(compareClaims([first,second])[0].right.original,'전환율 21%')
  for (const patch of [{period:'2025'}, {unit:'%p'}, {target:undefined}, {baseline:undefined}]) {
    assert.equal(compareClaims([first,{...second,...patch}])[0].kind,'review')
  }
  assert.deepEqual(compareClaims([first,{...second,caseId:'other'}]),[])
})
test('source impact counts only unmasked presentations and keeps snapshots immutable', () => {
  const snapshot = { revision:3, sequences:[{id:'a',pageIds:['p'],overrides:[]},{id:'b',pageIds:['p'],overrides:[{pageId:'p',elementId:'e'}]},{id:'c',pageIds:['p'],overrides:[]}], submissions:[{id:'s',pageIds:['p']}] }
  const before = structuredClone(snapshot)
  const result = sourceImpact(snapshot,'p','e',['e'])
  assert.deepEqual(result.affected,['a','c']); assert.deepEqual(result.masked,['b']); assert.deepEqual(result.unchangedSubmissions,['s'])
  assert.deepEqual(snapshot,before)
  assert.deepEqual(sourceImpact(snapshot,'p','e',[]).conflicts,['a','b','c'])
  assert.equal(commonValueImpact(snapshot,'name',[{pageId:'p',elementId:'e',key:'name'}],{p:['e']})[0].affected.length,2)
})
