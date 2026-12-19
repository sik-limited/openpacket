import test from 'node:test'
import assert from 'node:assert/strict'
import {prepareSelection} from '../src/lib/domains/review/proposal.ts'
const proposal = {id:'p',projectId:'project',expectedRevision:3,changes:Array.from({length:5},(_,i)=>({id:String(i),pageId:`page${i}`,expectedVersion:'1',dependsOn:[],payload:{text:String(i)}}))}
const actual = {revision:3,versions:Object.fromEntries(proposal.changes.map((c)=>[c.pageId,'1']))}
test('plans only selected pages and never mutates the proposal',()=>{
  const before=structuredClone(proposal), result=prepareSelection(proposal,['1','3'],actual)
  assert.equal(result.ok,true); assert.deepEqual(result.changes.map((c)=>c.pageId),['page1','page3'])
  result.changes[0].payload.text='changed'; assert.deepEqual(proposal,before)
})
test('rejects changed versions, revision, and missing dependencies before any writes',()=>{
  assert.deepEqual(prepareSelection(proposal,['1','3'],{...actual,versions:{...actual.versions,page3:'2'}}).conflicts,['page3'])
  assert.equal(prepareSelection(proposal,['1'],{...actual,revision:4}).ok,false)
  const dependent=structuredClone(proposal); dependent.changes[1].dependsOn=['0']
  assert.equal(prepareSelection(dependent,['1'],actual).ok,false)
  assert.equal(prepareSelection(dependent,['0','1'],actual).ok,true)
})
test('rejects dependency cycles including self-dependency',()=>{
  const cyclic=structuredClone(proposal)
  cyclic.changes[0].dependsOn=['1']; cyclic.changes[1].dependsOn=['0']
  assert.equal(prepareSelection(cyclic,['0','1'],actual).ok,false)
  cyclic.changes[0].dependsOn=['0']
  assert.equal(prepareSelection(cyclic,['0'],actual).ok,false)
})
