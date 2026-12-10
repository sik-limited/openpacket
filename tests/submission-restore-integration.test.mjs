import { command, upload, download, isCommand } from './commands.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { parseDocument, DomUtils } from 'htmlparser2'

test('submitted snapshot becomes a detached editable presentation atomically', async () => {
  const dir=await mkdtemp(join(tmpdir(),'submission-restore-')), finder=createServer().listen(0,'127.0.0.1'); await once(finder,'listening'); const port=finder.address().port; finder.close()
  const root=`http://127.0.0.1:${port}`, server=spawn(process.execPath,['build'],{env:{...process.env,PORT:String(port),ORIGIN:root,HOST:'127.0.0.1',OPENPACKET_DATA:dir,OPENPACKET_SAMPLES:'off',OPENPACKET_LLM:'off'},stdio:'ignore'}); let browser
  try {
    for(let i=0;i<100;i++){if((await fetch(root).catch(()=>null))?.ok)break;await delay(100)}
    const call=(name,args={},status=200)=>command(root,name,args,status)
    const post=(name,args,status=200)=>command(root,name,args,status)
    let p=await call('create_project',{title:'제출 포트폴리오',pageSize:'a4'}); const projectId=p.id, oldPage=p.order[0]
    const submittedSize={unit:'mm',width:210,height:297}, editedSize={unit:'px',width:1920,height:1080}
    const write=async(name,args={})=>p=await call(name,{projectId,expectedRevision:p.revision,...args})
    const base64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a6cAAAAASUVORK5CYII='
    const asset=await post('upload_asset',{projectId,name:'test.png',fileId:await upload(root,Buffer.from(base64,'base64'))})
    await write('patch_page',{pageId:oldPage,operations:[{op:'set',part:'html',text:`<h1 data-common-key="name">기본</h1><span data-template="page-number">#</span><img src="asset://${asset.hash}">`}]})
    await write('set_page_visibility',{pageId:oldPage,visibility:'public'}); await write('set_common_value',{key:'name',value:'제출 당시',kind:'name'})
    const exported=await post('export_portfolio',{projectId,revision:p.revision,format:'pdf'})
    const unverified=await upload(root,await download(root,exported.fileId))
    await post('save_submission',{projectId,fileId:unverified,company:'회사',role:'디자이너',posting:'공고'},400)
    const frozen=await post('save_submission',{projectId,fileId:exported.fileId,company:'회사',role:'디자이너',posting:'공고'})
    assert.deepEqual((await post('get_submission',{id:frozen.id})).snapshot.pages[0].pageSize,submittedSize)
    const original=await download(root,(await post('get_submission',{id:frozen.id,download:true})).fileId)
    const publicRevision=p.revision
    await write('set_page_visibility',{pageId:oldPage,visibility:'internal'})
    await post('export_portfolio',{projectId,revision:publicRevision,format:'pdf'},422)
    await post('save_submission',{projectId,fileId:exported.fileId,company:'회사',role:'디자이너',posting:'공고'},400)
    assert.deepEqual(await download(root,(await post('get_submission',{id:frozen.id,download:true})).fileId),original)
    await write('set_page_visibility',{pageId:oldPage,visibility:'public'})
    await write('set_common_value',{key:'name',value:'현재 값',kind:'name'})
    await write('set_page_size',{pageSize:'full-hd'})
    const previousRevision=p.revision, historyBefore=await call('history',{projectId}), originalOrder=[...p.order]
    await call('create_sequence_from_submission',{projectId,expectedRevision:previousRevision-1,submissionId:frozen.id,name:'옛 제출'},409)
    const other=await call('create_project',{title:'다른 프로젝트'}); await call('create_sequence_from_submission',{projectId:other.id,expectedRevision:other.revision,submissionId:frozen.id,name:'허용 안 됨'},400)
    browser=await chromium.launch({channel:existsSync(chromium.executablePath())?'chromium':'chrome'}); const tab=await browser.newPage({ locale: 'ko-KR' })
    await tab.goto(root+'/p/'+projectId); await tab.getByRole('button',{name:'저장 기록'}).click(); await tab.getByText('보관한 제출본 1개',{exact:true}).click(); await tab.getByRole('button',{name:'새 그룹으로 복사'}).click(); await tab.getByRole('textbox',{name:'새 그룹 이름'}).fill('편집 복사본')
    const response=tab.waitForResponse(r=>isCommand(r.request(),'create_sequence_from_submission')); await tab.getByRole('button',{name:'만들기',exact:true}).click(); assert.equal((await response).status(),200)
    p=await call('get_project',{projectId}); assert.equal(p.revision,previousRevision+1); assert.deepEqual(p.order,originalOrder)
    const sequence=p.slideGroups.find(s=>s.name==='편집 복사본'); assert.ok(sequence); assert.notEqual(sequence.order[0],oldPage); assert.equal(sequence.sourceSubmission.id,frozen.id)
    const originalVersion=p.pages.find(c=>c.id===oldPage).version, copy=p.pages.find(c=>c.id===sequence.order[0]); assert.notEqual(copy.version,originalVersion)
    assert.deepEqual(p.pageSize,editedSize); assert.deepEqual(copy.pageSize,submittedSize)
    const page=await call('get_page',{projectId,pageId:copy.id}); assert.match(DomUtils.textContent(parseDocument(page.html)),/제출 당시/); assert.doesNotMatch(page.html,/data-common-key|data-template/); assert.match(page.html,/asset:\/\//)
    assert.equal((await call('history',{projectId})).length,historyBefore.length+1)
    assert.deepEqual(await download(root,(await post('get_submission',{id:frozen.id,download:true})).fileId),original)
    const sql=new DatabaseSync(join(dir, 'default', 'portfolio.sqlite')); sql.prepare('DELETE FROM project_assets WHERE project=? AND hash=?').run(projectId,asset.hash); sql.close()
    await call('create_sequence_from_submission',{projectId,expectedRevision:p.revision,submissionId:frozen.id,name:'누락 자산'},400)
    assert.equal((await call('get_project',{projectId})).revision,p.revision)
  } finally {await browser?.close();server.kill('SIGKILL');await rm(dir,{recursive:true,force:true})}
})
