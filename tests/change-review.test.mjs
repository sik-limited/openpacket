import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { compile } from 'svelte/compiler'
import { prepareSelection } from '../src/lib/domains/review/proposal.ts'
test('review component compiles with named checkbox labels and explicit submit',async()=>{
  const source=await readFile(new URL('../src/lib/domains/review/ui/ChangeReview.svelte',import.meta.url),'utf8')
  const result=compile(source,{filename:'ChangeReview.svelte',generate:'server'})
  assert.equal(result.warnings.filter((warning)=>warning.code.startsWith('a11y_')).length,0)
  assert.match(source,/<form onsubmit=\{submit\}>/)
  assert.match(source,/<input type="checkbox"/)
})
test('unselected or dependency-invalid change cannot be approved',()=>{
  const proposal={id:'p',projectId:'x',expectedRevision:1,changes:[{id:'a',pageId:'1',expectedVersion:'v',dependsOn:['b'],payload:'x'},{id:'b',pageId:'2',expectedVersion:'v',dependsOn:[],payload:'y'}]}
  const current={revision:1,versions:{1:'v',2:'v'}}
  assert.equal(prepareSelection(proposal,[],current).ok,false)
  assert.equal(prepareSelection(proposal,['a'],current).ok,false)
  assert.equal(prepareSelection(proposal,['a','b'],current).ok,true)
})
