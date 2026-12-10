import { command } from './commands.mjs'
import {test,before,after} from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:net'
import {once} from 'node:events'
let root,server,dir
before(async()=>{const f=createServer().listen(0,'127.0.0.1');await once(f,'listening');const port=f.address().port;f.close();root=`http://127.0.0.1:${port}`;dir=await mkdtemp(join(tmpdir(),'matching-api-'));server=spawn(process.execPath,['build'],{env:{...process.env,OPENPACKET_DATA:dir,OPENPACKET_SAMPLES:'off',OPENPACKET_LLM:'off',HOST:'127.0.0.1',PORT:String(port),ORIGIN:root},stdio:'ignore'});for(let i=0;i<100;i++){if((await fetch(root).catch(()=>null))?.ok)return;await new Promise(r=>setTimeout(r,80))}throw Error('server failed')})
after(async()=>{server?.kill();if(dir)await rm(dir,{recursive:true,force:true})})
const post=(name,args,status=200)=>command(root,name,args,status)
test('explicit job links expose only current public original and never reuse changed job',async()=>{
 let p=await post('create_project',{title:'matching'});p=await post('add_page',{projectId:p.id,expectedRevision:p.revision,title:'case',html:'<h1>React experience</h1>'});const page=p.pages.at(-1)
 p=await post('set_page_visibility',{projectId:p.id,expectedRevision:p.revision,pageId:page.id,visibility:'public'})
 p=await post('save_page_evidence',{projectId:p.id,expectedRevision:p.revision,pageId:page.id,items:[{id:'e',claim:'not the quote',kind:'technology',visibility:'public',source:{kind:'page',pageId:page.id,version:String(page.version),start:0,end:5}}]})
 const job='필수 요건\n- React', req='requirement-8'
 let result=await post('review_recommendation',{projectId:p.id,job,limit:2});assert.equal(result.requirements[0].status,'insufficient')
 p=await post('save_requirement_links',{projectId:p.id,expectedRevision:p.revision,job,links:[{requirementId:req,evidenceId:'e'}]})
 result=await post('review_recommendation',{projectId:p.id,job,limit:2});assert.equal(result.requirements[0].status,'included');assert.equal(result.evidence[result.requirements[0].evidenceIds[0]].quote,'React')
 assert.equal((await post('review_recommendation',{projectId:p.id,job:job+' ',limit:2})).requirements[0].status,'insufficient')
 const old=p.revision;p=await post('patch_page',{projectId:p.id,expectedRevision:p.revision,pageId:page.id,operations:[{op:'set_text',selector:'h1',text:'Other'}]})
 assert.equal((await post('review_recommendation',{projectId:p.id,job,limit:2})).requirements[0].status,'insufficient')
 await post('review_recommendation',{projectId:p.id,revision:old,job,limit:2},409)
 const summary=await post('get_wiki_summary',{projectId:p.id,pageId:page.id});assert.ok(['missing','stale','unavailable'].includes(summary.status))
 const revision=p.revision;await post('generate_wiki_summary',{projectId:p.id,pageId:page.id});assert.equal((await post('get_project',{projectId:p.id})).revision,revision)
})
test('restoring a prior project state removes fields added later',async()=>{
 let p=await post('create_project',{title:'restore fields'});const initial=p.revision,page=p.pages[0]
 p=await post('set_page_dependencies',{projectId:p.id,expectedRevision:p.revision,pageId:page.id,requires:[],companions:[]})
 const job='필수 요건\n- 능력'
 p=await post('save_requirement_links',{projectId:p.id,expectedRevision:p.revision,job,links:[]})
 p=await post('restore',{projectId:p.id,expectedRevision:p.revision,revision:initial})
 assert.equal(p.dependencies,undefined)
 const {createHash}=await import('node:crypto'); const hash=createHash('sha256').update(job).digest('hex')
 const links=await post('get_requirement_links',{projectId:p.id,jobHash:hash});assert.deepEqual(links.links,[])
})
test('ranking searches public body and does not use private notes',async()=>{
 let p=await post('create_project',{title:'lexical ranking'})
 p=await post('add_page',{projectId:p.id,expectedRevision:p.revision,title:'body',html:'<p>React 개발 사례</p>',notes:''});const a=p.pages.at(-1)
 p=await post('add_page',{projectId:p.id,expectedRevision:p.revision,title:'notes',html:'<p>다른 사례</p>',notes:'React React React 개발'});const b=p.pages.at(-1)
 for(const pageId of [a.id,b.id]) p=await post('set_page_visibility',{projectId:p.id,expectedRevision:p.revision,pageId,visibility:'public'})
 const result=await post('review_recommendation',{projectId:p.id,job:'필수 요건\n- React 개발',limit:1})
 assert.equal(result.plan.ok,true);assert.deepEqual(result.plan.order,[a.id])
})
