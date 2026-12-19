import test from 'node:test'
import assert from 'node:assert/strict'
import {copyPages} from '../src/lib/domains/library/copy-pages.ts'
test('copy remaps references, detaches bytes and excludes private data',()=>{
  const source={projectId:'old',pages:[{id:'p',version:'v',title:'case',html:'hello',css:'',js:'',notes:'private',visibility:'internal',assetIds:['a'],commonKeys:['contact']}],assets:[{id:'a',hash:'h',bytes:new Uint8Array([1,2])}],groups:[{id:'g',pageIds:['p']}],relations:[{id:'r',from:'p',to:'other',kind:'before'}],sequences:[{id:'s',pageIds:['p'],job:'private job'}],commonValues:{contact:'secret'}}
  const ids={pages:{p:'p2'},versions:{v:'v2'},assets:{a:'a2'},groups:{g:'g2'},relations:{},sequences:{s:'s2'}}
  const result=copyPages(source,['p'],ids,[])
  assert.equal(result.pages[0].id,'p2'); assert.equal(result.pages[0].visibility,'internal'); assert.equal(result.pages[0].notes,undefined)
  assert.deepEqual(result.groups[0].pageIds,['p2']); assert.equal(result.sequences[0].job,undefined)
  assert.deepEqual(result.missing.map((x)=>x.kind),['commonValue','relatedPage'])
  source.assets[0].bytes[0]=9; source.pages[0].html='changed'
  assert.equal(result.assets[0].bytes[0],1); assert.equal(result.pages[0].html,'hello')
  assert.throws(()=>copyPages(source,['p'],{...ids,pages:{p:'p'}},[]))
})
