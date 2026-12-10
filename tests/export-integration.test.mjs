import { command, upload, download } from './commands.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { PDFDocument } from 'pdf-lib'
import { DatabaseSync } from 'node:sqlite'

test('export reports real PDF and size, blocks unknown visibility and render errors', async t => {
  const portFinder = createServer().listen(0, '127.0.0.1'); await once(portFinder, 'listening')
  const { port } = portFinder.address(); portFinder.close()
  const root = `http://127.0.0.1:${port}`, dir = await mkdtemp(join(tmpdir(), 'export-test-'))
  const server = spawn(process.execPath, ['build'], { env: { ...process.env, OPENPACKET_SAMPLES:'off', OPENPACKET_DATA:dir, ORIGIN:root, HOST:'127.0.0.1', PORT:String(port) }, stdio:'ignore' })
  t.after(async () => { server.kill('SIGKILL'); await rm(dir, { recursive:true, force:true }) })
  for (let i = 0; i < 100; i++) { if ((await fetch(root).catch(() => null))?.ok) break; await delay(80) }
  const tool=(name,args)=>command(root,name,args)
  const exportFile=(p,more={},status=200)=>command(root,'export_portfolio',{projectId:p.id,revision:p.revision,format:'pdf',...more},status)
  let p = await tool('create_project', {title:'Export'})
  let response = await exportFile(p,{},422)
  assert.equal(response.details[0].code, 'visibility-review')
  p = await tool('set_page_visibility', {projectId:p.id, expectedRevision:p.revision, pageId:p.order[0], visibility:'public'})
  response = await exportFile(p, {sizeLimit:1})
  const result = response, bytes = await download(root,result.fileId)
  assert.equal(result.report.verification.bytes, bytes.length)
  assert.equal(result.report.budget.overBy, bytes.length - 1)
  assert.equal(result.report.budget.fits, false)
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1)
  const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/WQAAAABJRU5ErkJggg=='
  const asset = await command(root,'upload_asset',{projectId:p.id,name:'test.png',fileId:await upload(root,Buffer.from(pngBase64,'base64'))})
  p = await tool('patch_page', {projectId:p.id, expectedRevision:p.revision, pageId:p.order[0], operations:[{op:'set',part:'html',text:`<img src="asset://${asset.hash}" style="width:100px;height:100px">`}]})
  const version = p.pages.find(page => page.id === p.order[0]).version
  const sql = new DatabaseSync(join(dir, 'default', 'portfolio.sqlite'))
  sql.prepare('INSERT OR IGNORE INTO asset_version_sets VALUES(?)').run(version)
  sql.prepare('INSERT OR IGNORE INTO version_assets VALUES(?,?)').run(version, asset.hash)
  sql.close()
  response = await exportFile(p, {format:'png'})
  let hydrated = response
  assert.equal(hydrated.report.issues.some(issue => issue.code === 'image'), false)
  const thumb = await fetch(root + '/api/thumb/' + version + '?projectId=' + p.id + '&revision=' + p.revision)
  assert.equal(thumb.status, 200)
  response = await exportFile(p)
  hydrated = response
  assert.equal(hydrated.report.issues.some(issue => issue.code === 'image'), false)
  p = await tool('patch_page', {projectId:p.id, expectedRevision:p.revision, pageId:p.order[0], operations:[{op:'set',part:'html',text:'<h1 style="font-size:90px" data-common-key="name"></h1>'}]})
  const projectSql = new DatabaseSync(join(dir, 'default', 'portfolio.sqlite'))
  const original = JSON.parse(projectSql.prepare('SELECT data FROM projects WHERE id=?').get(p.id).data)
  original.commonValues = {name:{value:'FIRST',version:'1'}}
  projectSql.prepare('UPDATE projects SET data=? WHERE id=?').run(JSON.stringify(original), p.id)
  projectSql.prepare('UPDATE history SET data=? WHERE project=? AND revision=?').run(JSON.stringify(original), p.id, p.revision)
  const next = structuredClone(original); next.revision += 1000; next.commonValues.name.value = 'SECOND'
  projectSql.prepare('INSERT INTO history VALUES(?,?,?,?,?,?)').run(p.id, next.revision, Date.now(), 'save', 'second', JSON.stringify(next))
  projectSql.close()
  const params = state => `?projectId=${state.id}&revision=${state.revision}&pageId=${state.order[0]}`
  const pageVersion = p.pages.find(page => page.id === p.order[0]).version
  const thumbFirst = await (await fetch(root + '/api/thumb/' + pageVersion + params(original))).arrayBuffer()
  const thumbSecond = await (await fetch(root + '/api/thumb/' + pageVersion + params(next))).arrayBuffer()
  assert.notDeepEqual(Buffer.from(thumbFirst), Buffer.from(thumbSecond))
  const imageFirst = await exportFile(original, {format:'png'})
  const imageSecond = await exportFile(next, {format:'png'})
  assert.notDeepEqual(await download(root,imageFirst.fileId), await download(root,imageSecond.fileId))
  assert.equal((await fetch(root + '/api/thumb/' + (pageVersion + 100000) + params(original))).status, 400)
  p = await tool('patch_page', {projectId:p.id, expectedRevision:p.revision, pageId:p.order[0], operations:[{op:'set',part:'js',text:'throw new Error("broken render")'}]})
  response = await exportFile(p,{},422)
  assert.equal(response.details[0].code, 'render')
})
