import './korean-locale.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {applyPresentationCommand} from '../src/lib/server/domains/sequences/presentation-commands.ts'
class Conflict extends Error {}
const deps={Conflict,card:(p,id)=>{const c=p.pages.find(x=>x.id===id);if(!c)throw Error('슬라이드를 찾지 못했습니다.');return c},source:()=>({html:'<h1 data-element-id="a">old</h1>'})}
const project=()=>({id:'p',revision:4,pages:[{id:'x',version:1}],slideGroups:[{id:'s',order:['x']}],order:['x']})
test('versioned override writes only selected presentation and clears individually',()=>{
 const p=project(),args={projectId:'p',expectedRevision:4,sequenceId:'s',pageId:'x',elementId:'a'}
 assert.equal(applyPresentationCommand(p,{name:'set_sequence_text',args:{...args,sourceVersion:1,text:'new'}},deps),'그룹별 문구 변경')
 assert.equal(p.slideGroups[0].overrides.x[0].text,'new');assert.equal(p.defaultOverrides,undefined)
 assert.throws(()=>applyPresentationCommand(p,{name:'set_sequence_text',args:{...args,sourceVersion:2,text:'bad'}},deps),Conflict)
 applyPresentationCommand(p,{name:'clear_sequence_text',args},deps);assert.equal(p.slideGroups[0].overrides.x,undefined)
})
test('common values and numbering preserve validation and labels',()=>{
 const p=project(),write={projectId:'p',expectedRevision:4}
 assert.throws(()=>applyPresentationCommand(p,{name:'set_common_value',args:{...write,key:'metric',value:'1',kind:'metric'}},deps),/측정 기간/)
 applyPresentationCommand(p,{name:'set_common_value',args:{...write,key:'name',value:'Lee'}},deps);assert.equal(p.commonValues.name.version,'5')
 applyPresentationCommand(p,{name:'set_presentation_numbering',args:{...write,sequenceId:'s',coverPageId:'x',numberCover:true}},deps)
 assert.equal(p.coverPageId,'x');assert.equal(p.slideGroups[0].numberCover,true);assert.equal(p.revision,4)
})
