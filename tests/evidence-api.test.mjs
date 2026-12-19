import { command, upload, download } from './commands.mjs'
import {test,before,after} from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:net'
import {once} from 'node:events'
let root,server,dir
before(async()=>{const finder=createServer().listen(0,'127.0.0.1');await once(finder,'listening');const port=finder.address().port;finder.close();root=`http://127.0.0.1:${port}`;dir=await mkdtemp(join(tmpdir(),'evidence-api-'));server=spawn(process.execPath,['build'],{env:{...process.env,BODY_SIZE_LIMIT:'256M',OPENPACKET_DATA:dir,OPENPACKET_SAMPLES:'off',OPENPACKET_LLM:'off',HOST:'127.0.0.1',PORT:String(port),ORIGIN:root},stdio:'ignore'});for(let i=0;i<100;i++){if((await fetch(root).catch(()=>null))?.ok)return;await new Promise(r=>setTimeout(r,80))}throw Error('server failed')})
after(async()=>{server?.kill();if(dir)await rm(dir,{recursive:true,force:true})})
const post=(name,args,status=200)=>command(root,name,args,status)
test('evidence remains private outside local editor, respects versions and survives backup',async()=>{
 let p=await post('create_project',{title:'evidence'})
 p=await post('add_page',{projectId:p.id,expectedRevision:p.revision,title:'case',html:'<h1>React outcome</h1>'})
 const page=p.pages.at(-1);p=await post('set_page_visibility',{projectId:p.id,expectedRevision:p.revision,pageId:page.id,visibility:'public'})
 const items=[{id:'private',claim:'secret claim',kind:'outcome',visibility:'internal',source:{kind:'file',pageId:page.id,version:String(page.version),path:'/private/not-found'}},{id:'public',claim:'React outcome',kind:'technology',visibility:'public',source:{kind:'page',pageId:page.id,version:String(page.version),start:0,end:5}}]
 p=await post('save_page_evidence',{projectId:p.id,expectedRevision:p.revision,pageId:page.id,items});assert.doesNotMatch(JSON.stringify(p),/secret claim|private\/not-found/)
 const current=await post('get_project',{projectId:p.id});assert.doesNotMatch(JSON.stringify(current),/secret claim|private\/not-found/)
 const out=await post('get_public_evidence',{projectId:p.id});assert.deepEqual(out.evidence.map(e=>e.id),['public'])
 const local=await post('get_page_evidence',{projectId:p.id,pageId:page.id});assert.equal(local.evidence[0].source.available,false)
 await post('save_page_evidence',{projectId:p.id,expectedRevision:p.revision,pageId:page.id,items:[{...items[1],source:{...items[1].source,end:9999}}]},400)
 p=await post('patch_page',{projectId:p.id,expectedRevision:p.revision,pageId:page.id,operations:[{op:'set_text',selector:'h1',text:'changed'}]})
 assert.deepEqual((await post('get_public_evidence',{projectId:p.id})).evidence,[])
 const stale=await post('get_page_evidence',{projectId:p.id,pageId:page.id});assert.deepEqual(stale.staleIds,['private','public'])
 const backup=await post('create_backup',{projectId:p.id}), bytes=await download(root,backup.fileId)
 const copy=await post('restore_backup',{fileId:await upload(root,bytes)})
 const copyProject=await post('get_project',{projectId:copy.projectId}), copyPage=copyProject.pages.find(x=>x.title==='case')
 const restored=await post('get_page_evidence',{projectId:copy.projectId,pageId:copyPage.id})
 assert.equal(restored.evidence.length,2);assert.notEqual(restored.evidence[0].source.pageId,page.id);assert.notEqual(restored.evidence[0].source.version,String(page.version));assert.deepEqual(restored.staleIds,['private','public'])
})
test('explicit URL checks record server time, survive restore and follow public visibility',async()=>{
 let p=await post('create_project',{title:'url'});p=await post('add_page',{projectId:p.id,expectedRevision:p.revision,title:'case',html:'<p>text</p>'});const page=p.pages.at(-1)
 p=await post('set_page_visibility',{projectId:p.id,expectedRevision:p.revision,pageId:page.id,visibility:'public'})
 const item={id:'url',claim:'public source',kind:'case',visibility:'public',source:{kind:'url',pageId:page.id,version:String(page.version),url:'https://example.com/source'}}
 const checkedAt='2000-01-01T00:00:00Z'
 await post('save_page_evidence',{projectId:p.id,expectedRevision:p.revision,pageId:page.id,items:[{...item,source:{...item.source,available:true,checkedAt}}]},400)
 p=await post('save_page_evidence',{projectId:p.id,expectedRevision:p.revision,pageId:page.id,items:[item]})
 assert.equal((await post('get_public_evidence',{projectId:p.id})).evidence.length,0)
 const before=p.revision;p=await post('save_page_evidence',{projectId:p.id,expectedRevision:p.revision,pageId:page.id,items:[item],urlChecks:[{id:'url',available:true}]});assert.equal(p.revision,before+1)
 const local=await post('get_page_evidence',{projectId:p.id,pageId:page.id});assert.equal(local.evidence[0].source.available,true);assert.notEqual(local.evidence[0].source.checkedAt,checkedAt)
 const out=await post('get_public_evidence',{projectId:p.id});assert.deepEqual(out.evidence.map(e=>e.id),['url'])
 assert.equal(out.evidence[0].checkedAt,local.evidence[0].source.checkedAt)
 assert.equal(out.evidence[0].available,undefined)
 const backup=await post('create_backup',{projectId:p.id}),bytes=await download(root,backup.fileId),copy=await post('restore_backup',{fileId:await upload(root,bytes)})
 const project=await post('get_project',{projectId:copy.projectId}),copyPage=project.pages.find(c=>c.title==='case'),restored=await post('get_page_evidence',{projectId:copy.projectId,pageId:copyPage.id});assert.equal(restored.evidence[0].source.available,true);assert.equal(restored.evidence[0].source.checkedAt,local.evidence[0].source.checkedAt)
 p=await post('save_page_evidence',{projectId:p.id,expectedRevision:p.revision,pageId:page.id,items:[item],urlChecks:[{id:'url',available:false}]});assert.deepEqual((await post('get_public_evidence',{projectId:p.id})).evidence,[])
})
