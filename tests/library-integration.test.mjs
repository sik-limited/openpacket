import { visitProject } from './editor-session.mjs'
import { command, isCommand } from './commands.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'
import { chromium } from 'playwright'
import { descriptors } from '../src/lib/tools.ts'
assert.ok(!descriptors().some((tool) => tool.name === 'set_authoring_skill'))

test('HTML import is atomic and idempotent, archives preserve presentation and UI restores', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'library-int-')), input = join(dir, 'input'), data = join(dir, 'data')
  await mkdir(input); await mkdir(data)
  const home = join(dir, 'home'), skillDir = join(home, '.agents/skills/private-test'); await mkdir(skillDir,{recursive:true}); await writeFile(join(skillDir, 'SKILL.md'), '---\nname: private-test\ndescription: 비공개\n---\n\nSECRET-SKILL-BODY-7239\n')
  const finder = createServer().listen(0, '127.0.0.1'); await once(finder, 'listening'); const port = finder.address().port; finder.close()
  const origin = `http://127.0.0.1:${port}`
  const server = spawn(process.execPath,['build'],{ env:{...process.env, PORT:String(port), ORIGIN:origin, HOST:'127.0.0.1', OPENPACKET_DATA:data, HOME:home, OPENPACKET_SAMPLES:'off', OPENPACKET_LLM:'off'}, stdio:'ignore' })
  let browser
  try {
    for (let i=0;i<100;i++) { if ((await fetch(origin).catch(() => null))?.ok) break; await delay(100) }
    const call = (...args) => command(origin, ...args)
    let p = await call('create_project',{title:'검사'}); const initial = [...p.order]
    const catalog = await call('list_skill_files')
    assert.ok(catalog.skills.every(skill => skill.source === 'repository'))
    assert.ok(!JSON.stringify(catalog).includes('SECRET-SKILL-BODY-7239'))
    await call('get_skill_file', { id:'personal:private-test' }, 400)
    await call('set_authoring_skill',{projectId:p.id, expectedRevision:p.revision, mode:'skill', skillId:'personal:private-test'},404)
    await call('get_authoring_skill',{projectId:p.id,skillId:'personal:private-test'},400)
    assert.ok(!(await (await fetch(origin+'/p/'+p.id)).text()).includes('SECRET-SKILL-BODY-7239'))
    const storage = new DatabaseSync(join(data, 'default', 'portfolio.sqlite'))
    // A blank project already owns the bundled font. Count only assets added by this import.
    const beforeAssets = Number(storage.prepare('SELECT count(*) AS n FROM assets').get().n)
    const beforeLinks = Number(storage.prepare('SELECT count(*) AS n FROM version_assets').get().n)
    assert.ok(!storage.prepare('SELECT data FROM projects WHERE id=?').get(p.id).data.includes('SECRET-SKILL-BODY-7239')); storage.close()

    const files = []
    for (let i=0;i<30;i++) { const path = `${i}.html`; files.push({path}); await writeFile(join(input,path), `<h1>React 사례 ${i}</h1><img src="${i===29?'missing.png':'shared.png'}">`) }
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a6cAAAAASUVORK5CYII=', 'base64'); await writeFile(join(input,'shared.png'),png)
    const args = {projectId:p.id,root:input,files}
    const preview = await call('preview_import_pages',args); assert.equal(preview.valid,false); assert.equal(preview.failures.length,1)
    await call('import_pages',{...args,expectedRevision:p.revision},400,'batch1')
    assert.equal((await call('get_project',{projectId:p.id})).pages.length,1)
    await writeFile(join(input,'missing.png'),png)
    const ok = await call('preview_import_pages',args); assert.equal(ok.valid,true); assert.equal(ok.expectedCount,30); assert.equal(ok.assets.length,1)
    const startRevision = p.revision
    p = await call('import_pages',{...args,expectedRevision:startRevision},200,'batch1')
    assert.equal(p.pages.length,31); assert.deepEqual(p.order,initial); assert.equal(p.importResult.pageIds.length,30)
    const retry = await call('import_pages',{...args,expectedRevision:startRevision},200,'batch1'); assert.deepEqual(retry.importResult,p.importResult); assert.equal(retry.revision,p.revision)
    const db = new DatabaseSync(join(data, 'default', 'portfolio.sqlite'))
    assert.equal(Number(db.prepare('SELECT count(*) AS n FROM assets').get().n) - beforeAssets, 1)
    assert.equal(Number(db.prepare('SELECT count(*) AS n FROM version_assets').get().n) - beforeLinks, 30)
    db.close()
    const id=p.importResult.pageIds[0], page=await call('get_page',{projectId:p.id,pageId:id}); assert.match(page.html,/asset:\/\/[a-f0-9]{64}/)
    p=await call('patch_page',{projectId:p.id,expectedRevision:p.revision,pageId:id,notes:'수정 후에도 자산 보존'})
    const db2 = new DatabaseSync(join(data, 'default', 'portfolio.sqlite')); const version = p.pages.find((c)=>c.id===id).version; assert.equal(Number(db2.prepare('SELECT count(*) AS n FROM version_assets WHERE version=?').get(version).n),1); db2.close()
    await call('add_page',{projectId:p.id,expectedRevision:p.revision,title:'무효 자산',html:'<img src="asset://'+'a'.repeat(64)+'">'},400)
    assert.equal((await call('get_project',{projectId:p.id})).revision,p.revision)
    p=await call('set_page_visibility',{projectId:p.id,pageId:id,visibility:'public',expectedRevision:p.revision})
    p=await call('set_order',{projectId:p.id,order:[...initial,id],expectedRevision:p.revision})
    p=await call('save_sequence',{projectId:p.id,name:'회사 A',expectedRevision:p.revision})
    const order=[...p.order], sequences=JSON.stringify(p.slideGroups)
    p=await call('set_page_archived',{projectId:p.id,pageId:id,archived:true,expectedRevision:p.revision})
    assert.deepEqual(p.order,order); assert.equal(JSON.stringify(p.slideGroups),sequences)
    assert.ok(!(await call('search_memory',{projectId:p.id,query:'React 사례 0',scope:'editor'})).hits.some((x)=>x.id===id))
    assert.ok(!(await call('match_job',{projectId:p.id,job:'React 개발'})).order.includes(id))
    assert.ok((await call('get_page',{projectId:p.id,pageId:id})).html.includes('React'))
    browser=await chromium.launch({channel:existsSync(chromium.executablePath())?'chromium':'chrome'}); const tab=await browser.newPage({ locale: 'ko-KR' })
    await visitProject(tab,origin,p.id); await tab.getByRole('button',{name:/전체 슬라이드/}).click(); await tab.getByLabel('보관된 장만 보기').check()
    await tab.getByRole('button',{name:'보관에서 복귀'}).click(); const response = tab.waitForResponse((r) => isCommand(r.request(), 'set_page_archived') && r.request().method() === 'POST'); await tab.getByRole('button',{name:'복귀',exact:true}).click(); const restoreResponse = await response; assert.equal(restoreResponse.status(),200,await restoreResponse.text())
    const restored=await call('get_project',{projectId:p.id}); assert.equal(restored.pages.find((c)=>c.id===id).archived,false); assert.deepEqual(restored.order,order)
  } finally { await browser?.close(); server.kill('SIGKILL'); await rm(dir,{recursive:true,force:true}) }
})
