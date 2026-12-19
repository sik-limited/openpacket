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
before(async()=>{const f=createServer().listen(0,'127.0.0.1');await once(f,'listening');const port=f.address().port;f.close();root=`http://127.0.0.1:${port}`;dir=await mkdtemp(join(tmpdir(),'copy-api-'));server=spawn(process.execPath,['build'],{env:{...process.env,BODY_SIZE_LIMIT:'256M',OPENPACKET_DATA:dir,OPENPACKET_SAMPLES:'off',OPENPACKET_LLM:'off',HOST:'127.0.0.1',PORT:String(port),ORIGIN:root},stdio:'ignore'});for(let i=0;i<100;i++){if((await fetch(root).catch(()=>null))?.ok)return;await new Promise(r=>setTimeout(r,80))}throw Error('server failed')})
after(async()=>{server?.kill();if(dir)await rm(dir,{recursive:true,force:true})})
const post=(name,args,status=200)=>command(root,name,args,status)
test('historical copy uses confirmed snapshot, preserves target order and restores backup',async()=>{
 let source=await post('create_project',{title:'source'});const asset=await post('upload_asset',{projectId:source.id,name:'image.png',fileId:await upload(root,Buffer.from('iVBORw0KGgo=','base64'))});const html=`<h1>original</h1><img src="asset://${asset.hash}">`;source=await post('add_page',{projectId:source.id,expectedRevision:source.revision,title:'A',html,notes:'private'});const a=source.pages.at(-1)
 source=await post('add_page',{projectId:source.id,expectedRevision:source.revision,title:'B',html:'<h1>B</h1>'});const b=source.pages.at(-1)
 source=await post('set_page_dependencies',{projectId:source.id,expectedRevision:source.revision,pageId:b.id,requires:[a.id],companions:[]});const old=source.revision
 source=await post('patch_page',{projectId:source.id,expectedRevision:source.revision,pageId:a.id,operations:[{op:'set_text',selector:'h1',text:'new'}]})
 let target=await post('create_project',{title:'target'});const initial=[...target.order]
 const input={sourceProjectId:source.id,sourceRevision:old,targetProjectId:target.id,targetRevision:target.revision,pageIds:[b.id]}
 const preview=await post('preview_copy_pages',input);assert.equal(preview.valid,true);assert.equal(preview.missing[0].kind,'prerequisite')
 const invalid={projectId:target.id,expectedRevision:target.revision,sourceProjectId:source.id,sourceRevision:old,pageIds:[a.id],token:preview.token}
 await post('copy_pages',invalid,409);assert.equal((await post('get_project',{projectId:target.id})).revision,target.revision)
 const all={...input,pageIds:[a.id,b.id]}, checked=await post('preview_copy_pages',all)
 target=await post('copy_pages',{projectId:target.id,expectedRevision:target.revision,sourceProjectId:source.id,sourceRevision:old,pageIds:all.pageIds,token:checked.token})
 assert.deepEqual(target.order,initial);const [newA,newB]=target.copyResult.pageIds
 const copied=await post('get_page',{projectId:target.id,pageId:newA});assert.equal(copied.html,html);assert.ok((await post('list_assets',{projectId:target.id})).assets.some(x=>x.hash===asset.hash));assert.equal(copied.notes,'');assert.notEqual(copied.version,a.version);assert.equal(copied.origin.sourceVersion,a.version)
 assert.deepEqual(target.dependencies[newB].requires,[newA])
 const backup=await post('create_backup',{projectId:target.id}), bytes=await download(root,backup.fileId)
 const restored=await post('restore_backup',{fileId:await upload(root,bytes)}),project=await post('get_project',{projectId:restored.projectId}),copyA=project.pages.find(p=>p.origin?.sourcePageId===a.id),copyB=project.pages.find(p=>p.origin?.sourcePageId===b.id)
 assert.ok(copyA && copyB);assert.deepEqual(project.dependencies[copyB.id].requires,[copyA.id]);assert.equal(copyA.origin.sourceProjectId,source.id)
})

test('historical public pages cannot regain public status after current restriction',async()=>{
 let source=await post('create_project',{title:'restricted'});const id=source.order[0]
 source=await post('set_page_visibility',{projectId:source.id,expectedRevision:source.revision,pageId:id,visibility:'public'});const old=source.revision
 const target=await post('create_project',{title:'target'})
 const input={sourceProjectId:source.id,sourceRevision:old,targetProjectId:target.id,targetRevision:target.revision,pageIds:[id]}
 const prior=await post('preview_copy_pages',input)
 source=await post('set_page_visibility',{projectId:source.id,expectedRevision:source.revision,pageId:id,visibility:'internal'})
 await post('copy_pages',{projectId:target.id,expectedRevision:target.revision,sourceProjectId:source.id,sourceRevision:old,pageIds:[id],token:prior.token},409)
 const latest=await post('preview_copy_pages',input);assert.equal(latest.pages[0].visibility,'internal')
 const copied=await post('copy_pages',{projectId:target.id,expectedRevision:target.revision,sourceProjectId:source.id,sourceRevision:old,pageIds:[id],token:latest.token})
 assert.equal(copied.pages.find(p=>p.id===copied.copyResult.pageIds[0]).visibility,'internal')
})

test('historical resizing, undo, backup and cross-project copying preserve page dimensions without new source versions', async () => {
  const classic = { unit: 'px', width: 1024, height: 768 }
  const wide = { unit: 'px', width: 1920, height: 1080 }
  const paper = { unit: 'mm', width: 210, height: 297 }
  let source = await post('create_project', { title: 'Sized source', pageSize: '4:3' })
  const coverId = source.order[0]
  const edit = async (name, args = {}) =>
    (source = await post(name, { projectId: source.id, expectedRevision: source.revision, ...args }))

  await edit('add_page', { title: 'Portrait', html: '<p>Portrait</p>', pageSize: 'a4' })
  const original = source
  const portraitId = original.order[1]
  const versions = original.pages.map(({ id, version }) => [id, version])
  assert.deepEqual(original.pageSize, classic)
  assert.deepEqual(original.pages[1].pageSize, paper)

  await edit('set_page_size', { pageSize: 'full-hd' })
  const resized = source
  assert.deepEqual(resized.pageSize, wide)
  assert.ok(resized.pages.every((page) => page.pageSize === undefined))
  assert.deepEqual(resized.pages.map(({ id, version }) => [id, version]), versions)
  const changes = await post('history', { projectId: source.id, pageId: portraitId })
  assert.deepEqual(changes.map(({ revision }) => revision), [resized.revision, original.revision])
  assert.equal(changes[0].version, changes[1].version)

  await edit('restore', { revision: original.revision, pageId: coverId })
  assert.deepEqual(source.pageSize, wide)
  assert.deepEqual(source.pages[0].pageSize, classic)
  assert.equal(source.pages[1].pageSize, undefined)
  assert.deepEqual(source.pages.map(({ id, version }) => [id, version]), versions)

  await edit('undo')
  assert.deepEqual(source.pageSize, wide)
  assert.equal(source.pages[0].pageSize, undefined)
  await edit('redo')
  assert.deepEqual(source.pages[0].pageSize, classic)

  await edit('restore', { revision: original.revision })
  assert.deepEqual(source.pageSize, classic)
  assert.equal(source.pages[0].pageSize, undefined)
  assert.deepEqual(source.pages[1].pageSize, paper)

  const backup = await post('create_backup', { projectId: source.id })
  const bytes = await download(root, backup.fileId)
  const restored = await post('restore_backup', { fileId: await upload(root, bytes) })
  const copiedProject = await post('get_project', { projectId: restored.projectId })
  assert.deepEqual(copiedProject.pageSize, classic)
  assert.deepEqual(copiedProject.pages.find(({ title }) => title === 'Portrait').pageSize, paper)
  const pastProject = await post('get_project', { projectId: restored.projectId, atRevision: resized.revision })
  assert.deepEqual(pastProject.pageSize, wide)
  assert.ok(pastProject.pages.every((page) => page.pageSize === undefined))

  await edit('set_page_size', { pageSize: 'full-hd' })
  const target = await post('create_project', { title: 'Sized target', pageSize: 'a4' })
  const input = {
    sourceProjectId: source.id,
    sourceRevision: original.revision,
    targetProjectId: target.id,
    targetRevision: target.revision,
    pageIds: [coverId, portraitId]
  }
  const preview = await post('preview_copy_pages', input)
  assert.deepEqual(preview.pages.map(({ pageSize }) => pageSize), [classic, paper])
  const copied = await post('copy_pages', {
    projectId: target.id,
    expectedRevision: target.revision,
    sourceProjectId: input.sourceProjectId,
    sourceRevision: input.sourceRevision,
    pageIds: input.pageIds,
    token: preview.token
  })
  assert.deepEqual(copied.pageSize, paper)
  assert.deepEqual(copied.pages.slice(1).map(({ pageSize }) => pageSize), [classic, paper])
})
