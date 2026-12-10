import './korean-locale.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {planSubmissionRestore} from '../src/lib/server/domains/history/restore-plan.ts'
test('restore requires all sources and intact assets and returns independent copies',()=>{
  const bytes=Buffer.from('asset'), hash=createHash('sha256').update(bytes).digest('hex')
  const snapshot={projectId:'p',revision:1,order:['a'],pages:[{id:'a',version:10,title:'A',content:{html:'before',css:'',js:''},assetHashes:[hash],pageSize:{unit:'mm',width:210,height:297}}]}
  const assets=[{hash,mime:'image/png',bytes}]
  const result=planSubmissionRestore(snapshot,assets)
  snapshot.pages[0].content.html='after'; snapshot.pages[0].pageSize.width=1; bytes[0]=0
  assert.equal(result.pages[0].content.html,'before'); assert.equal(result.assets[0].bytes[0],97)
  assert.deepEqual(result.pages[0].pageSize,{unit:'mm',width:210,height:297})
  assert.throws(()=>planSubmissionRestore(snapshot,assets))
  snapshot.pages[0].pageSize.width=210
  assert.throws(()=>planSubmissionRestore(snapshot,[]),/자산이 없습니다/)
  assert.throws(()=>planSubmissionRestore(snapshot,assets),/무결성/)
  assert.throws(()=>planSubmissionRestore({...snapshot,order:['missing']},[]),/일치하지/)
})
