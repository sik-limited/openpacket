import './korean-locale.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkClaims } from '../src/lib/server/domains/review/claim-check.ts'
const base={id:'1',caseId:'case',pageId:'a',original:'전환율 12%',metric:'전환율',target:'고객',period:'2025',baseline:'전년',value:12,unit:'%'}
test('reports same-context discrepancy by input ID without echoing supplied quotes',()=>{
  const result=checkClaims({claims:[base,{...base,id:'2',pageId:'b',original:'전환율 21%',value:21}]})
  assert.equal(result.conflicts.length,1)
  assert.equal(result.conflicts[0].leftId,'1')
  assert.equal(result.conflicts[0].rightId,'2')
  assert.doesNotMatch(JSON.stringify(result), /전환율 12%|전환율 21%/)
})
test('separates different or incomplete context and rejects ambiguous input',()=>{
  for(const patch of [{period:'2024'},{unit:'%p'},{baseline:''}]){
    const result=checkClaims({claims:[base,{...base,...patch,id:'2',value:21}]})
    assert.equal(result.conflicts.length,0);assert.equal(result.reviews.length,1)
  }
  assert.throws(()=>checkClaims({claims:[base,base]}),/중복/)
  assert.throws(()=>checkClaims({claims:[base,{...base,id:'2',caseId:''}]}))
})
