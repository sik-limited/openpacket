import { command } from './commands.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'

test('presentation edits stay scoped, validate conflicts, and restore through history', async () => {
  const dir=await mkdtemp(join(tmpdir(),'presentation-test-')), socket=createServer().listen(0,'127.0.0.1'); await once(socket,'listening'); const port=socket.address().port; socket.close()
  const origin=`http://127.0.0.1:${port}`
  const server=spawn(process.execPath,['build'],{env:{...process.env,PORT:String(port),ORIGIN:origin,HOST:'127.0.0.1',OPENPACKET_DATA:dir,OPENPACKET_SAMPLES:'off',OPENPACKET_LLM:'off'},stdio:'ignore'})
  try {
    for(let i=0;i<100;i++){if((await fetch(origin).catch(()=>null))?.ok)break;await delay(100)}
    const call = (...args) => command(origin, ...args)
    let p=await call('create_project',{title:'포트폴리오'}), projectId=p.id
    const write=async(name,args={})=>p=await call(name,{projectId,expectedRevision:p.revision,...args})
    await write('add_page',{title:'사례',html:'<h1 data-element-id="headline">원본</h1><p data-element-id="summary">설명</p><span data-common-key="contact">-</span><span data-template="page-number">#</span><span data-template="total-pages">#</span>'})
    const pageId=p.order[1], version=p.pages.find((c)=>c.id===pageId).version
    await write('save_sequence',{name:'회사 A'}); const a=p.slideGroups[0].id
    await write('save_sequence',{name:'회사 B'}); const b=p.slideGroups[0].id
    await write('set_common_value',{key:'contact',value:'hello@example.com',kind:'contact'})
    const commonRev=p.revision
    await write('set_presentation_numbering',{sequenceId:a,coverPageId:p.order[0],numberCover:false})
    await write('set_sequence_text',{sequenceId:a,pageId,elementId:'headline',sourceVersion:version,text:'회사 A 성과'})
    await write('set_sequence_text',{sequenceId:a,pageId,elementId:'summary',sourceVersion:version,text:'A 설명'})
    const inspect=async(sequenceId)=>call('inspect_presentation_page',{projectId,sequenceId,pageId})
    let view=await inspect(a); assert.match(view.resolvedHtml,/회사 A 성과/); assert.match(view.resolvedHtml,/hello@example.com/); assert.match(view.resolvedHtml,/>1<\/span>/); assert.equal(view.slots.length,3)
    assert.match((await inspect(b)).resolvedHtml,/>원본<\/h1>/); assert.match((await inspect(null)).resolvedHtml,/>원본<\/h1>/)
    assert.match((await call('get_page',{projectId,pageId})).html,/>원본<\/h1>/)
    await call('set_sequence_text',{projectId,expectedRevision:p.revision,sequenceId:a,pageId,elementId:'absent',sourceVersion:version,text:'x'},409)
    await call('set_common_value',{projectId,expectedRevision:p.revision,key:'metric',value:'12%',kind:'metric'},400)
    await write('clear_sequence_text',{sequenceId:a,pageId,elementId:'headline'}); view=await inspect(a); assert.match(view.resolvedHtml,/>원본<\/h1>/); assert.match(view.resolvedHtml,/A 설명/)
    await write('patch_page',{pageId,operations:[{op:'set_text',selector:'h1',text:'새 원본'}]}); view=await inspect(a); assert.equal(view.conflicts[0].reason,'stale')
    await call('set_sequence_text',{projectId,expectedRevision:p.revision,sequenceId:a,pageId,elementId:'headline',sourceVersion:version,text:'이전'},409)
    await write('clear_sequence_text',{sequenceId:a,pageId,elementId:'summary'}); assert.equal((await inspect(a)).conflicts.length,0)
    const newVersion=p.pages.find((c)=>c.id===pageId).version
    await write('set_sequence_text',{sequenceId:null,pageId,elementId:'headline',sourceVersion:newVersion,text:'기본 문구'})
    await write('set_presentation_numbering',{sequenceId:null,numberCover:true})
    await write('restore',{revision:commonRev}); assert.equal(p.commonValues.contact.value,'hello@example.com'); assert.equal(p.slideGroups.find((s)=>s.id===a).overrides,undefined); assert.equal(p.defaultOverrides,undefined); assert.equal(p.defaultNumberCover,undefined)
  } finally {server.kill('SIGKILL');await rm(dir,{recursive:true,force:true})}
})
