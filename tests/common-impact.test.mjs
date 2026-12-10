import './korean-locale.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {commonChangeImpact} from '../src/lib/server/domains/review/common-impact.ts'
test('common change distinguishes direct override mask, conflicts and frozen submissions',()=>{
 const slide={title:'Page',html:'<span data-element-id="name" data-common-key="name">old</span>',css:'',js:'',notes:''}
 const project={id:'p',revision:3,pages:[{id:'a',version:1}],order:['a'],slideGroups:[
  {id:'a1',name:'First',order:['a']},
  {id:'a2',name:'Masked',order:['a'],overrides:{a:[{elementId:'name',sourceVersion:'1',text:'Custom'}]}},
  {id:'a3',name:'Conflict',order:['a'],overrides:{a:[{elementId:'name',sourceVersion:'99',text:'Custom'}]}}],commonValues:{name:{value:'Old',version:'1'}}}
 const snapshot=JSON.stringify(project),result=commonChangeImpact(project,'name','New',()=>slide,[{id:'saved',pageIds:['a']}])
 assert.deepEqual(result.results.map(x=>x.status),['affected','affected','masked','conflict'])
 assert.deepEqual(result.unchangedSubmissions,['saved']);assert.equal(JSON.stringify(project),snapshot)
 assert.throws(()=>commonChangeImpact(project,'missing','X',()=>slide,[]),/찾지/)
})
