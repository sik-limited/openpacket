import { command } from './commands.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'

test('saved evidence compares actual current page excerpts without modifying history',async t=>{
  const finder=createServer().listen(0,'127.0.0.1');await once(finder,'listening');const {port}=finder.address();finder.close()
  const dir=await mkdtemp(join(tmpdir(),'claims-api-')),root=`http://127.0.0.1:${port}`
  const server=spawn(process.execPath,['build'],{env:{...process.env,OPENPACKET_DATA:dir,OPENPACKET_SAMPLES:'off',ORIGIN:root,HOST:'127.0.0.1',PORT:String(port)},stdio:'ignore'})
  t.after(async()=>{server.kill('SIGKILL');await rm(dir,{recursive:true,force:true})})
  for(let i=0;i<100;i++){if((await fetch(root).catch(()=>null))?.ok)break;await delay(80)}
  const post=(name,args,status=200)=>command(root,name,args,status)
  const tool=(name,args)=>command(root,name,args)
  const firstQuote = '고객 전년 2025 전환율 12%'
  const secondQuote = '고객 전년 2025 전환율 21%'
  const earlierQuote = '고객 전년 2024 전환율 21%'
  let p=await tool('create_project',{title:'claims'})
  p=await tool('patch_page',{projectId:p.id,expectedRevision:p.revision,pageId:p.order[0],operations:[{op:'set',part:'html',text:'<p>'+firstQuote+'</p>'}]})
  p=await tool('add_page',{projectId:p.id,expectedRevision:p.revision,title:'Second',html:'<p>'+secondQuote+'</p>'})
  const [first,second]=p.order
  const make=(id,card,value,quote,period='2025')=>({id,claim:'성과',kind:'outcome',visibility:'public',source:{kind:'page',pageId:card.id,version:String(card.version),start:0,end:quote.length},outcome:{caseId:'case',metric:'전환율',target:'고객',period,baseline:'전년',value,unit:'%'}})
  let card=p.pages.find(x=>x.id===first)
  p=await post('save_page_evidence',{projectId:p.id,expectedRevision:p.revision,pageId:first,items:[make('one',card,12,firstQuote)]})
  card=p.pages.find(x=>x.id===second)
  p=await post('save_page_evidence',{projectId:p.id,expectedRevision:p.revision,pageId:second,items:[make('two',card,21,secondQuote)]})
  const saved=await post('check_project_claims',{projectId:p.id,revision:p.revision})
  assert.equal(saved.conflicts.length,1)
  const { leftId, rightId } = saved.conflicts[0]
  assert.equal(saved.claims[leftId].original,firstQuote)
  assert.equal(saved.claims[rightId].original,secondQuote)
  assert.deepEqual(saved.claims[leftId].location,{start:0,end:firstQuote.length})
  const unchanged=await tool('get_project',{projectId:p.id});assert.equal(unchanged.revision,p.revision)
  await post('check_project_claims',{projectId:p.id,revision:p.revision-1},409)
  p=await tool('patch_page',{projectId:p.id,expectedRevision:p.revision,pageId:second,operations:[{op:'set',part:'html',text:'<p>'+earlierQuote+'</p>'}]})
  card=p.pages.find(x=>x.id===second)
  p=await post('save_page_evidence',{projectId:p.id,expectedRevision:p.revision,pageId:second,items:[make('two',card,21,earlierQuote,'2024')]})
  const otherPeriod=await post('check_project_claims',{projectId:p.id,revision:p.revision})
  assert.equal(otherPeriod.conflicts.length,0);assert.equal(otherPeriod.reviews.length,1)
  p=await post('save_page_evidence',{projectId:p.id,expectedRevision:p.revision,pageId:second,items:[make('two',card,99,earlierQuote,'2024')]})
  const wrong=await post('check_project_claims',{projectId:p.id,revision:p.revision})
  assert.equal(wrong.conflicts.length,0);assert.equal(wrong.unverified.length,1)
  p=await tool('patch_page',{projectId:p.id,expectedRevision:p.revision,pageId:second,operations:[{op:'set',part:'html',text:'<p>30%</p>'}]})
  const stale=await post('check_project_claims',{projectId:p.id,revision:p.revision})
  assert.equal(stale.conflicts.length,0);assert.equal(stale.unverified.length,1)
})
