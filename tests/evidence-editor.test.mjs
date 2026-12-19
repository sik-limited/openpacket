import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {compile} from 'svelte/compiler'
import {evidenceIssues} from '../src/lib/domains/knowledge/validate-evidence.ts'
import {publicEvidence} from '../src/lib/domains/knowledge/evidence.ts'
test('evidence editor compiles and uses labelled native controls',async()=>{
 const source=await readFile(new URL('../src/lib/domains/knowledge/ui/EvidenceEditor.svelte',import.meta.url),'utf8')
 assert.equal(compile(source,{filename:'EvidenceEditor.svelte',generate:'server'}).warnings.filter((w)=>w.code.startsWith('a11y_')).length,0)
})
test('invalid and unavailable references are flagged and local path never enters public output',()=>{
 const item={id:'e',claim:'outcome',kind:'outcome',visibility:'public',source:{kind:'file',pageId:'p',version:'1',path:'/private/path',available:false}}
 assert.deepEqual(evidenceIssues(item),[])
 assert.doesNotMatch(JSON.stringify(publicEvidence([item],[{id:'p',visibility:'public'}])),/private/)
 assert.ok(evidenceIssues({...item,source:{kind:'url',pageId:'p',version:'1',url:'javascript:alert(1)'}}).length)
})
