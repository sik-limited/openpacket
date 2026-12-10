import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reviewRecommendation } from '../src/lib/server/domains/matching/recommendation.ts'

const project = () => ({id:'p',revision:1,updated:1,title:'P',sample:false,pages:[
  {id:'a',title:'A',version:1,visibility:'public'}, {id:'b',title:'B',version:2,visibility:'public'},
  {id:'c',title:'C',version:3,visibility:'internal'}, {id:'d',title:'D',version:4,visibility:'public'}],
  order:['a','b'],slideGroups:[],dependencies:{b:{requires:['a'],companions:[]}},defaultRules:{required:['a'],excluded:[],fixed:[]}})
const job='필수\n- React\n우대\n- Test'
test('recommendation never promotes absent, private or mismatched evidence',()=>{
  const p=project(), input=[{requirementId:'requirement-5',pageId:'c',quote:'secret',visibility:'public',pageVisibility:'public'},
    {requirementId:'requirement-5',pageId:'a',quote:'unconfirmed',visibility:'review',pageVisibility:'public'}]
  const result=reviewRecommendation(p,job,2,undefined,input)
  assert.ok(result.requirements.every(row=>row.status==='insufficient'))
  assert.ok(result.plan.ok)
  assert.ok(!result.plan.order.includes('c'))
  assert.deepEqual(p.order,['a','b'])
})
test('trusted public evidence distinguishes included and elsewhere and replacements honor prerequisites',()=>{
  const p=project(), requirements=reviewRecommendation(p,job,2).requirements
  const evidence=[{id:'e-react',requirementId:requirements[0].requirement.id,pageId:'a',version:'1',location:{start:0,end:10},quote:'React work',visibility:'public',pageVisibility:'public'},
    {id:'e-test',requirementId:requirements[1].requirement.id,pageId:'d',version:'4',location:{start:0,end:9},quote:'Test work',visibility:'public',pageVisibility:'public'}]
  const result=reviewRecommendation(p,job,2,'b',evidence)
  assert.deepEqual(result.requirements.map(row=>row.status),['included','elsewhere'])
  assert.ok(result.alternatives.ok)
  assert.deepEqual(result.alternatives.options[0].order,['a','d'])
  assert.equal(reviewRecommendation(p,job,2,'a',evidence).alternatives.ok,false)
})
test('returns one copy of an exact citation linked to multiple requirements',()=>{
  const p=project()
  const requirements=[{id:'first',text:'React',kind:'required'},{id:'second',text:'Test',kind:'preferred'}]
  const citation={id:'same',pageId:'d',version:'4',location:{start:5,end:15},quote:'React Test',visibility:'public',pageVisibility:'public'}
  const result=reviewRecommendation(p,job,2,undefined,requirements.map(({id})=>({...citation,requirementId:id})),undefined,{requirements})
  assert.deepEqual(result.requirements.map(({status,proposedStatus,evidenceIds})=>[status,proposedStatus,evidenceIds]),[
    ['elsewhere','included',['same']], ['elsewhere','included',['same']]
  ])
  assert.deepEqual(Object.keys(result.evidence),['same'])
  assert.deepEqual(result.evidence.same.location,{start:5,end:15})
  assert.equal(JSON.stringify(result).split('React Test').length,2)
})
test('required and fixed constraints fail closed when page count is insufficient',()=>{
  const p=project();p.defaultRules={required:['a','b'],excluded:[],fixed:[]}
  const result=reviewRecommendation(p,job,1)
  assert.equal(result.plan.ok,false)
  assert.equal(result.plan.minimum,2)
  assert.deepEqual(result.plan.order,p.order)
})
test('240 candidates obey limit and fixed position',()=>{
  const p=project();p.pages=Array.from({length:240},(_,i)=>({id:`p${i}`,title:`Page ${i}`,version:i+1,visibility:'public'}));p.order=p.pages.slice(0,12).map(x=>x.id);p.dependencies={};p.defaultRules={required:['p4'],excluded:['p5'],fixed:[{pageId:'p8',position:6}]}
  const result=reviewRecommendation(p,job,25)
  assert.equal(result.plan.ok,true)
  assert.equal(result.plan.order.length,25)
  assert.equal(result.plan.order[6],'p8')
  assert.ok(result.plan.order.includes('p4'))
  assert.ok(!result.plan.order.includes('p5'))
})
