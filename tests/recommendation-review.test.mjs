import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {compile} from 'svelte/compiler'
import {coverage,planOrder,replacement} from '../src/lib/domains/matching/recommend.ts'
test('recommendation review compiles, exposes explicit actions and has no automatic writes',async()=>{
 const src=await readFile(new URL('../src/lib/domains/matching/ui/RecommendationReview.svelte',import.meta.url),'utf8')
 assert.equal(compile(src,{filename:'RecommendationReview.svelte',generate:'server'}).warnings.filter((w)=>w.code.startsWith('a11y_')).length,0)
 assert.doesNotMatch(src,/fetch\(/); assert.match(src,/onclick=\{\(\)=>choose/)
})
test('coverage and conflicting recommendations preserve the current order',()=>{
 const req=[{id:'r',text:'React',kind:'required',start:0,end:5}], evidence=[{requirementId:'r',pageId:'b',quote:'React',visibility:'public',pageVisibility:'public'}]
 assert.equal(coverage(req,evidence,['a'])[0].status,'elsewhere')
 const rules={required:['b'],excluded:['b'],fixed:[]}
 const plan=planOrder(['a'],[{id:'a',score:1},{id:'b',score:1}],2,rules)
 assert.equal(plan.ok,false);assert.deepEqual(plan.order,['a'])
 assert.equal(replacement(['a'],'a',[{id:'b',score:1}],{required:[],excluded:[],fixed:[{pageId:'a',position:0}]},evidence).ok,false)
})
test('link editor invalidates suggestions on job edits and requires explicit save',async()=>{
 const src=await readFile(new URL('../src/lib/domains/matching/ui/RecommendationPanel.svelte',import.meta.url),'utf8')
 assert.equal(compile(src,{filename:'RecommendationPanel.svelte',generate:'server'}).warnings.filter((w)=>w.code.startsWith('a11y_')).length,0)
 assert.match(src,/oninput=\{clear\}/);assert.match(src,/onclick=\{saveLinks\}/);assert.match(src,/\.status\s*===\s*409/)
})
