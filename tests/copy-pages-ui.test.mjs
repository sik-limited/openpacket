import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {compile} from 'svelte/compiler'
import {copyPages} from '../src/lib/domains/library/copy-pages.ts'
test('copy UI uses labelled controls and compiles without accessibility warnings',async()=>{
 const src=await readFile(new URL('../src/lib/domains/library/ui/CopyPages.svelte',import.meta.url),'utf8')
 assert.equal(compile(src,{filename:'CopyPages.svelte',generate:'server'}).warnings.filter((w)=>w.code.startsWith('a11y_')).length,0)
 assert.doesNotMatch(src,/fetch\(/)
})
test('preview plan leaves source and selected IDs untouched',()=>{
 const source={projectId:'p',pages:[{id:'a',version:'1',title:'A',html:'',css:'',js:'',assetIds:[],commonKeys:[]}],assets:[],groups:[],relations:[],sequences:[],commonValues:{}}
 const selected=['a'], original=structuredClone({source,selected})
 copyPages(source,selected,{pages:{a:'b'},versions:{1:'2'},assets:{},groups:{},relations:{},sequences:{}},[])
 assert.deepEqual({source,selected},original)
})
