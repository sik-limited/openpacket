import './korean-locale.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {redactLocalPaths} from '../src/lib/domains/knowledge/redact.ts'
import {publicEvidence} from '../src/lib/domains/knowledge/evidence.ts'
test('removes Unicode, home and Windows paths but keeps public URLs',()=>{
 for(const path of ['/Users/사용자/비밀자료','~/비밀자료/결과','C:\\Users\\홍길동\\secret.txt','/tmp/비밀','file:///Users/홍길동/My Folder/비밀 (최종).pdf','/Users/홍길동/My Folder/비밀 (최종).pdf','C:\\Users\\홍길동\\My Folder\\비밀 (최종).pdf']) assert.equal(redactLocalPaths(path),'[로컬 경로 제외]')
 const url='https://example.com/사용자/공개?q=1';assert.equal(redactLocalPaths(url),url)
 const item={id:'x',claim:'위치 /Users/사용자/비밀자료',kind:'case',visibility:'public',source:{kind:'page',pageId:'p',version:'1',start:0,end:1}}
 assert.doesNotMatch(JSON.stringify(publicEvidence([item],[{id:'p',visibility:'public'}])),/사용자|비밀자료/)
})
test('public summaries redact text and citations without modifying stored objects',async()=>{
 const {publicSummary}=await import('../src/lib/server/domains/knowledge/public-summary.ts')
 const original={status:'ready',projectId:'p',pageId:'a',version:1,sentences:[{text:'저장 위치 ~/문서/비밀 파일',sources:[{pageId:'a',version:1,field:'body',start:0,end:20,quote:'파일 /Users/사용자/비밀 자료'}]}]}
 const copy=structuredClone(original), result=publicSummary(original)
 assert.doesNotMatch(JSON.stringify(result),/문서|사용자|비밀/);assert.deepEqual(original,copy)
 assert.equal(publicSummary({status:'unavailable',message:'모델 없음'}).status,'unavailable')
})
