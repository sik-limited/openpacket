import { command, download, upload, isCommand } from './commands.mjs'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { ResourceUpdatedNotificationSchema } from '@modelcontextprotocol/sdk/types.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { unzipSync } from 'fflate'
import { PDFDocument } from 'pdf-lib'
import { chromium } from 'playwright'
import { existsSync } from 'node:fs'
let root, server, dir
before(async () => {
  const portFinder = createServer().listen(0, '127.0.0.1')
  await once(portFinder, 'listening')
  const { port } = portFinder.address()
  portFinder.close()
  root = 'http://127.0.0.1:' + port
  dir = await mkdtemp(join(tmpdir(), 'openpacket-test-'))
  server = spawn(process.execPath, ['build'], {
    env: {
      ...process.env,
      OPENPACKET_SAMPLES: 'off',
      OPENPACKET_LLM: 'off',
      OPENPACKET_DATA: dir,
      BODY_SIZE_LIMIT: '256M',
      ORIGIN: root,
      HOST: '127.0.0.1',
      PORT: String(port)
    },
    stdio: ['ignore', 'pipe', 'inherit']
  })
  for (let i = 0; i < 100; i++) {
    if ((await fetch(root).catch(() => null))?.ok) return
    await delay(80)
  }
  throw Error('Start failed')
})
after(async () => {
  server?.kill('SIGKILL')
  if (dir) await rm(dir, { recursive: true, force: true })
})
const call = (...args) => command(root, ...args)
test('localizes concurrent requests by language preference without changing URLs', async () => {
  const cases = [
    ['en-US', 'en'],
    ['ko-KR', 'ko'],
    ['ja-JP', 'ja'],
    ['fr-CA', 'fr'],
    ['es-MX', 'es'],
    ['de-AT', 'de'],
    ['zh-CN', 'en'],
    ['zh-CN,fr-BE;q=0.9,en;q=0.5', 'fr']
  ]
  await Promise.all(
    cases.map(async ([preference, locale]) => {
      const headers = { 'accept-language': preference, 'content-type': 'application/json' }
      const home = await fetch(root, { headers })
      const html = await home.text()
      const messages = (await import(`../messages/${locale}.json`, { with: { type: 'json' } })).default
      assert.equal(home.url, root + '/')
      assert.ok(html.includes(`<html lang="${locale}"`))
      assert.ok(html.includes(messages.gallery_new_project))
      const error = await fetch(root + '/api/execute', {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: 'unknown' })
      })
      assert.equal(error.status, 404)
      assert.equal((await error.json()).error.message, messages.app_tool_unknown)
    })
  )
})

test('atomic patches, conflict rejection, sequences, drafts and scoped restores', async () => {
  let p = await call('create_project', { title: '테스트' })
  const a = p.order[0],
    projectId = p.id
  const write = async (name, args = {}) =>
    (p = await call(name, { projectId, expectedRevision: p.revision, ...args }))
  await write('add_page', { title: 'UI 개발', html: '<h1>React</h1>', notes: '디자인 시스템 구축' })
  const b = p.order[1]
  await write('set_page_visibility', { pageId: b, visibility: 'public' })
  const old = p.revision
  await call(
    'patch_page',
    {
      projectId,
      pageId: b,
      expectedRevision: old,
      operations: [
        { op: 'set_text', selector: 'h1', text: 'bad' },
        { op: 'remove', selector: 'h7' }
      ]
    },
    400
  )
  assert.equal((await call('get_page', { projectId, pageId: b })).html, '<h1>React</h1>')
  await write('patch_page', { pageId: b, operations: [{ op: 'set_text', selector: 'h1', text: 'Svelte' }] })
  await call('save_project', { projectId, expectedRevision: old }, 409)
  await call('set_order', { projectId, expectedRevision: p.revision, order: [a, a] }, 400)
  await write('set_order', { order: [b] })
  await write('save_sequence', { name: 'Svelte 지원', job: 'UI 개발자' })
  await write('save_project')
  const saved = p.revision
  await write('set_order', { order: [a, b] })
  await write('load_sequence', { sequenceId: p.slideGroups[0].id })
  assert.deepEqual(p.order, [b])
  await write('restore', { pageId: b, revision: old })
  assert.deepEqual(p.order, [b])
  assert.equal((await call('get_page', { projectId, pageId: b })).html, '<h1>React</h1>')
  assert.ok(
    (
      await call('search_memory', { projectId, scope: 'editor', query: '프론트엔드' })
    ).hits[0].topics.includes('프론트엔드')
  )
  const result = await call('match_job', { projectId, job: 'React 및 iOS 개발' })
  assert.ok(result.order.includes(b))
  assert.ok(result.gaps.some((g) => g.includes('iOS')))
  await write('restore', { revision: saved })
  assert.equal((await call('get_page', { projectId, pageId: b })).html, '<h1>Svelte</h1>')
  const hist = await call('history', { projectId, pageId: b })
  assert.ok(hist.some((h) => h.kind === 'draft') && hist.some((h) => h.kind === 'save'))
  assert.equal(p.revision, saved + 4)
})
test('stdio MCP and WebMCP edit through SSE and update a live sandboxed slide', async (t) => {
  const browser = await chromium.launch({
    channel: existsSync(chromium.executablePath()) ? 'chromium' : 'chrome'
  })
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'ko-KR' })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => {
    window.registered = {}
    Object.defineProperty(document, 'modelContext', {
      value: {
        registerTool(t) {
          window.registered[t.name] = t
        }
      }
    })
  })
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ['scripts/mcp.mjs'],
      env: { ...process.env, OPENPACKET_URL: root }
    })
  )
  t.after(() => client.close())
  const via = async (name, args) => {
    const result = await client.callTool({ name, arguments: args })
    assert.ok(!result.isError, result.content[0].text)
    return JSON.parse(result.content[0].text)
  }
  assert.ok((await client.listTools()).tools.some((t) => t.name === 'patch_page'))
  const p = await via('create_project', { title: 'Live' })
  const projectId = p.id,
    pageId = p.order[0]
  const uri = 'openpacket://workspaces/default/projects/' + projectId
  assert.ok((await client.listResources()).resources.some((resource) => resource.uri === uri))
  const notifications = []
  client.setNotificationHandler(ResourceUpdatedNotificationSchema, ({ params }) =>
    notifications.push(params.uri)
  )
  await client.subscribeResource({ uri })
  await page.goto(root + '/p/' + projectId)
  await page.waitForFunction(() => window.registered.patch_page !== undefined)
  await page.waitForFunction(
    async () => (await window.registered.get_editor_context.execute({})).editors?.length === 1
  )
  const live = async () => JSON.parse((await client.readResource({ uri })).contents[0].text)
  assert.equal((await live()).editors[0].pageId, pageId)
  const check = async (text) =>
    page.frameLocator('main iframe').getByText(text, { exact: true }).waitFor({ timeout: 5000 })
  await page.locator('.rail button').first().click()
  await check('Live')
  const patch = (text, expectedRevision) => ({
    projectId,
    pageId,
    expectedRevision,
    operations: [{ op: 'set_text', selector: 'h1', text }]
  })
  await via('patch_page', patch('MCP 갱신', 1))
  await check('MCP 갱신')
  await page.evaluate((args) => window.registered.patch_page.execute(args), patch('WebMCP 갱신', 2))
  await check('WebMCP 갱신')
  await page.getByRole('button', { name: '슬라이드 정보', exact: true }).click()
  const notes = page.getByLabel('소개', { exact: true })
  await notes.fill('웹 개발과 모션')
  await page.waitForFunction(
    async () => (await window.registered.get_editor_context.execute({})).editors[0]?.dirtyPageIds.length
  )
  assert.deepEqual((await live()).editors[0].dirtyPageIds, [pageId])
  const apiBlocked = await call('patch_page', patch('stale', 3), 409)
  assert.equal(apiBlocked.details.reason, 'editor_busy')
  const blocked = await client.callTool({ name: 'patch_page', arguments: patch('stale', 3) })
  assert.equal(JSON.parse(blocked.content[0].text).details.reason, 'editor_busy')
  notifications.length = 0
  const result = page.waitForResponse((r) => isCommand(r.request(), 'patch_page'), { timeout: 5000 })
  const response = await result
  assert.equal(response.status(), 200, await response.text())
  await check('WebMCP 갱신')
  const edited = await call('get_page', { projectId, pageId })
  assert.equal(edited.notes, '웹 개발과 모션')
  assert.ok(edited.html.includes('WebMCP 갱신'))
  assert.equal((await call('get_project', { projectId })).revision, 4)
  await page.waitForFunction(
    async () => !(await window.registered.get_editor_context.execute({})).editors[0]?.saving
  )
  const state = await live()
  assert.equal(state.revision, 4)
  assert.equal(state.lastChange.source, 'editor')
  assert.ok(notifications.includes(uri))
  const stale = await client.callTool({ name: 'patch_page', arguments: patch('stale', 3) })
  const details = JSON.parse(stale.content[0].text).details
  assert.deepEqual(details.changes.changedPageIds, [pageId])
  assert.equal(details.currentRevision, 4)
  assert.equal((await via('get_page', { projectId, pageId })).notes, '웹 개발과 모션')
  await client.unsubscribeResource({ uri })
  assert.deepEqual(errors, [])
})
test('PNG, JPG, ordered ZIP, PDF export', async () => {
  let p = await call('create_project', { title: '내보내기' })
  const projectId = p.id
  p = await call('add_page', {
    projectId,
    expectedRevision: p.revision,
    html: '<canvas></canvas>',
    js: "const g=document.querySelector('canvas').getContext('webgl2',{preserveDrawingBuffer:true});g.clearColor(1,0,0,1);g.clear(g.COLOR_BUFFER_BIT)"
  })
  for (const page of p.pages)
    p = await call('set_page_visibility', {
      projectId,
      expectedRevision: p.revision,
      pageId: page.id,
      visibility: 'public'
    })
  const revision = p.revision
  async function file(format, pageId) {
    const output = await call('export_portfolio', { projectId, revision, format, pageId })
    return download(root, output.fileId)
  }
  assert.equal((await file('png', p.order[0])).readUInt32BE(16), 1920)
  assert.equal((await file('jpg', p.order[0])).readUInt16BE(0), 0xffd8)
  assert.deepEqual(Object.keys(unzipSync(await file('png'))), ['001.png', '002.png'])
  assert.equal((await PDFDocument.load(await file('pdf'))).getPageCount(), 2)
})
test('board links, independent positions and named job presets survive reload', async (t) => {
  const browser = await chromium.launch({
    channel: existsSync(chromium.executablePath()) ? 'chromium' : 'chrome'
  })
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1100, height: 820 } })
  page.setDefaultTimeout(7000)
  let p = await call('create_project', { title: '보드' })
  const projectId = p.id
  for (const title of ['상세', '최종'])
    p = await call('add_page', { projectId, expectedRevision: p.revision, title, html: '<h1>React</h1>' })
  const [a, b, c] = p.order
  const wiki = await call('get_page_context', { projectId, pageId: c, scope: 'editor' })
  assert.ok(wiki.related.some((link) => link.pageId === b))
  await page.addInitScript(() => {
    const native = CanvasRenderingContext2D.prototype.strokeRect
    window.positions = []
    CanvasRenderingContext2D.prototype.strokeRect = function (...args) {
      if (args[2] === 294 && this.strokeStyle === '#161719') window.positions.push(this.getTransform().f)
      return native.apply(this, args)
    }
  })
  await page.route('**/api/execute', async (r) => {
    if (!isCommand(r.request(), 'move_page')) return r.continue()
    await delay(320)
    await r.continue()
  })
  await page.goto(root + '/p/' + p.id)
  assert.equal(await page.getByText(/공고 맞춤|연결점을|HTML 가져오기|^편집$/).count(), 0)
  const canvas = page.locator('canvas')
  await page.waitForFunction(() => document.querySelector('canvas')?.width > 300)
  const box = await canvas.boundingBox()
  const w = 294,
    h = (w * 9) / 16
  const z = Math.min(1.2, (box.width - 72) / (2 * 372 + w), (box.height - 105) / (h + 36))
  const left = box.x + box.width / 2 - (372 + w / 2) * z,
    y = box.y + box.height / 2 - 18 + 18 * z
  async function drag(fromX, toX, dy, name) {
    const done = page.waitForResponse((r) => isCommand(r.request(), name) && r.ok())
    await page.mouse.move(fromX, y)
    await page.mouse.down()
    await page.mouse.move(toX, y + dy, { steps: 12 })
    if (name === 'move_page')
      await page.evaluate(async () => {
        await new Promise(requestAnimationFrame)
        window.positions = window.positions.slice(-1)
      })
    await page.mouse.up()
    await done
    await page.waitForTimeout(120)
  }
  await drag(left + w * z, left + (744 + w / 2) * z, 0, 'set_order')
  await drag(left + 100 * z, left + 110 * z, 60, 'move_page')
  const points = await page.evaluate(() => window.positions)
  console.log('Drop frame Y positions:', points)
  assert.ok(points.length && Math.max(...points) - Math.min(...points) <= 1, 'Drop snapped back before save')
  const updated = await call('get_project', { projectId })
  assert.deepEqual(updated.order, [a, c, b])
  assert.ok(updated.pages[0].y > 50)
  const btn = (name) => page.getByRole('button', { name, exact: true })
  assert.equal(await btn('흐름도').count(), 0)
  const arranged = page.waitForResponse((r) => isCommand(r.request(), 'move_pages') && r.ok())
  await btn('자동 정렬').click()
  await btn('3장 정렬').click()
  await arranged
  const sorted = await call('get_project', { projectId })
  const originX = Math.min(...updated.pages.map((c) => c.x))
  assert.deepEqual(
    sorted.pages.map((c) => [c.x, c.y]),
    [
      [originX, 0],
      [originX + 732, 0],
      [originX + 366, 0]
    ]
  )
  const groups = async () => {
    await page.getByRole('button', { name: /^전체 슬라이드/ }).click()
    await btn('그룹 관리').click()
  }
  const settled = () => page.getByRole('dialog').waitFor({ state: 'detached' })
  await groups()
  await btn('새 그룹').click()
  await page.getByLabel('그룹 이름', { exact: true }).fill('UI 직무')
  await btn('현재 순서로 만들기').click()
  await settled()
  const saved = page.waitForResponse((r) => isCommand(r.request(), 'detach_page') && r.ok())
  await page.locator('.tile[aria-current="true"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '그룹에서 제외' }).click()
  await saved
  await groups()
  await page.locator('.pick').filter({ hasText: '기본 그룹' }).click()
  await settled()
  assert.equal(await page.locator('.run:not(.other) .tile').count(), 3)
  assert.equal(await page.locator('.run.other .tile').count(), 2)
  await groups()
  await btn('UI 직무 복사').click()
  await btn('복사').click()
  await settled()
  await page.reload()
  await page.waitForSelector('.tile')
  assert.equal(await page.locator('.run:not(.other) .tile').count(), 2)
  assert.equal(await page.locator('.run.other .tile').count(), 2)
  assert.equal(await page.locator('.loose .tile').count(), 1)
  await groups()
  await btn('UI 직무 복사본 이름 변경').click()
  await page.getByLabel('그룹 이름', { exact: true }).fill('별도 직무')
  await btn('변경').click()
  await settled()
  await groups()
  await btn('별도 직무 삭제').click()
  await btn('삭제').click()
  await settled()
  assert.equal((await call('get_project', { projectId })).slideGroups.length, 1)
  await page.locator('.tile').first().click()
  await page.locator('main iframe').waitFor()
  await btn('목차').click()
  assert.equal(await page.locator('.rail').count(), 0)
  await page.keyboard.press('Escape')
  await page.locator('main iframe').waitFor({ state: 'hidden' })
  await btn('목차').click()
  await btn('슬라이드 정보').click()
  await page.setViewportSize({ width: 375, height: 720 })
  await page.waitForFunction(() => document.querySelectorAll('aside').length === 1)
  await btn('목차').click()
  assert.equal(await page.locator('aside').count(), 1)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375)
})

test('multi-selection moves ten cards atomically and restores the previous layout', async (t) => {
  let p = await call('create_project', { title: '일괄 이동' })
  const projectId = p.id
  for (let i = 1; i < 10; i++)
    p = await call('add_page', { projectId, expectedRevision: p.revision, title: `사례 ${i}` })
  const original = p.pages.map(({ id, x, y }) => ({ id, x, y }))
  const before = p.revision
  await call(
    'move_pages',
    {
      projectId,
      expectedRevision: before,
      positions: [
        { pageId: p.pages[0].id, x: 1, y: 2 },
        { pageId: 'missing', x: 3, y: 4 }
      ]
    },
    400
  )
  assert.deepEqual(
    (await call('get_project', { projectId })).pages.map(({ id, x, y }) => ({ id, x, y })),
    original
  )
  const browser = await chromium.launch({
    channel: existsSync(chromium.executablePath()) ? 'chromium' : 'chrome'
  })
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1300, height: 900 } })
  await page.route('**/api/execute', async (route) => {
    if (!isCommand(route.request(), 'move_pages')) return route.continue()
    await delay(320)
    await route.continue()
  })
  await page.goto(root + '/p/' + projectId)
  await page.waitForFunction(() => document.querySelector('canvas')?.width > 300)
  await page
    .locator('.tile')
    .first()
    .click({ modifiers: ['Shift'] })
  await page.getByRole('button', { name: '전체 선택' }).click()
  await page.getByText('10장 선택', { exact: true }).waitFor()
  assert.equal(await page.locator('.tile[aria-pressed=true]').count(), 10)
  // An idle tab at the previous revision can be observed before the move's
  // busy update arrives. Wait for this tab's saved revision before restoring.
  const settled = page.waitForResponse((response) => {
    const request = response.request()
    if (!response.ok() || request.method() !== 'POST' || new URL(request.url()).pathname !== '/api/events')
      return false
    const update = request.postDataJSON()
    return update.projectId === projectId && update.state?.revision === before + 1 &&
      !update.state.saving && !update.state.dirtyPageIds.length
  })
  const response = page.waitForResponse((r) => isCommand(r.request(), 'move_pages') && r.ok())
  await page.keyboard.press('Shift+ArrowRight')
  await response
  p = await call('get_project', { projectId })
  assert.equal(p.revision, before + 1)
  assert.deepEqual(
    p.pages.map(({ id, x, y }) => ({ id, x, y })),
    original.map((c) => ({ ...c, x: c.x + 10 }))
  )
  assert.deepEqual(
    p.order,
    original.map((c) => c.id)
  )
  await settled
  p = await call('restore', { projectId, expectedRevision: p.revision, revision: before })
  assert.deepEqual(
    p.pages.map(({ id, x, y }) => ({ id, x, y })),
    original
  )
})

test('collapsed groups move all members while retaining the presentation order', async (t) => {
  let p = await call('create_project', { title: '그룹 테스트' })
  const projectId = p.id
  for (let i = 1; i < 5; i++)
    p = await call('add_page', { projectId, expectedRevision: p.revision, title: `그룹 사례 ${i}` })
  const ids = p.pages.map((c) => c.id)
  p = await call('set_order', { projectId, expectedRevision: p.revision, order: ids.slice(0, 3) })
  const original = p.pages.map(({ id, x, y }) => ({ id, x, y }))
  const browser = await chromium.launch({
    channel: existsSync(chromium.executablePath()) ? 'chromium' : 'chrome'
  })
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1300, height: 900 } })
  await page.addInitScript(() => {
    const stroke = CanvasRenderingContext2D.prototype.strokeRect
    window.groupPositions = []
    CanvasRenderingContext2D.prototype.strokeRect = function (...args) {
      if (args[2] === 294 && this.strokeStyle === '#161719') window.groupPositions.push(this.getTransform().f)
      return stroke.apply(this, args)
    }
  })
  await page.route('**/api/execute', async (route) => {
    if (!isCommand(route.request(), 'move_pages')) return route.continue()
    await delay(320)
    await route.continue()
  })
  await page.goto(root + '/p/' + projectId)
  await page.waitForFunction(() => document.querySelector('canvas')?.width > 300)
  await page
    .locator('.tile')
    .first()
    .click({ modifiers: ['Shift'] })
  await page.getByRole('button', { name: '전체 선택' }).click()
  await page.getByRole('button', { name: '대지 묶음', exact: true }).click()
  await page.getByLabel('대지 묶음 이름').fill('작업 사례')
  let saved = page.waitForResponse((r) => isCommand(r.request(), 'create_board_group') && r.ok())
  await page.getByRole('button', { name: '대지 묶기' }).click()
  await saved
  await page
    .locator('.tile')
    .first()
    .click({ modifiers: ['Shift'] })
  await page.getByRole('button', { name: '대지 묶음', exact: true }).click()
  await page.getByText('작업 사례 (3/5장)').waitFor()
  saved = page.waitForResponse((r) => isCommand(r.request(), 'set_board_group_collapsed') && r.ok())
  await page.getByRole('button', { name: '접기', exact: true }).click()
  await saved
  await page.getByRole('button', { name: '선택 해제', exact: true }).click()
  const canvas = page.locator('canvas')
  const box = await canvas.boundingBox()
  const width = 294,
    height = (width * 9) / 16
  const z = Math.min(1.2, (box.width - 72) / (3 * 372 + width), (box.height - 105) / (238 + height + 36))
  const x = box.x + (box.width - (3 * 372 + width) * z) / 2 + 100 * z
  const y = box.y + (box.height - 36 - (238 + height - 36) * z) / 2 + 80 * z
  saved = page.waitForResponse((r) => isCommand(r.request(), 'move_pages') && r.ok())
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 50, y + 30, { steps: 5 })
  await page.evaluate(async () => {
    await new Promise(requestAnimationFrame)
    window.groupPositions = window.groupPositions.slice(-1)
  })
  await page.mouse.up()
  await saved
  const positions = await page.evaluate(() => window.groupPositions)
  assert.ok(
    positions.length && Math.max(...positions) - Math.min(...positions) <= 1,
    'Group snapped back while saving'
  )
  p = await call('get_project', { projectId })
  const dx = p.pages[0].x - original[0].x,
    dy = p.pages[0].y - original[0].y
  assert.ok(dx && dy)
  assert.deepEqual(
    p.pages.map(({ id, x, y }) => ({ id, x, y })),
    original.map((c) => ({ ...c, x: c.x + dx, y: c.y + dy }))
  )
  assert.deepEqual(p.order, ids.slice(0, 3))
  await page
    .locator('.tile')
    .first()
    .click({ modifiers: ['Shift'] })
  await page.getByRole('button', { name: '대지 묶음', exact: true }).click()
  saved = page.waitForResponse((r) => isCommand(r.request(), 'set_board_group_collapsed') && r.ok())
  await page.getByRole('button', { name: '펼치기', exact: true }).click()
  await saved
  saved = page.waitForResponse((r) => isCommand(r.request(), 'remove_board_group') && r.ok())
  await page.getByRole('button', { name: '묶음 해제', exact: true }).click()
  await saved
  p = await call('get_project', { projectId })
  assert.equal(p.stacks.length, 0)
  assert.deepEqual(p.order, ids.slice(0, 3))
  assert.equal(p.pages.length, 5)
})

test('insert selected cases into another sequence without duplicating pages', async () => {
  let p = await call('create_project', { title: '그룹 삽입' })
  const projectId = p.id
  for (let i = 1; i < 5; i++)
    p = await call('add_page', { projectId, expectedRevision: p.revision, title: `사례 ${i}` })
  const ids = p.pages.map((c) => c.id)
  p = await call('save_sequence', {
    projectId,
    expectedRevision: p.revision,
    name: 'A사',
    order: ids.slice(0, 2)
  })
  const target = p.slideGroups[0].id
  const source = p.order.slice()
  const before = p.revision
  p = await call('insert_pages_into_sequence', {
    projectId,
    expectedRevision: p.revision,
    sequenceId: target,
    pageIds: ids,
    index: 1
  })
  assert.deepEqual(p.insertion, { inserted: ids.slice(2), skipped: ids.slice(0, 2) })
  assert.deepEqual(p.slideGroups[0].order, [ids[0], ...ids.slice(2), ids[1]])
  assert.deepEqual(p.order, source)
  assert.equal(p.pages.length, 5)
  assert.equal(p.revision, before + 1)
  const unchanged = await call('insert_pages_into_sequence', {
    projectId,
    expectedRevision: p.revision,
    sequenceId: target,
    pageIds: ids,
    index: 0
  })
  assert.equal(unchanged.revision, p.revision)
  assert.equal(unchanged.insertion.skipped.length, 5)
  await call(
    'insert_pages_into_sequence',
    { projectId, expectedRevision: p.revision, sequenceId: target, pageIds: ['missing'], index: 0 },
    400
  )
  p = await call('load_sequence', { projectId, expectedRevision: p.revision, sequenceId: target })
  p = await call('set_order', { projectId, expectedRevision: p.revision, order: ids.slice(0, 2) })
  p = await call('insert_pages_into_sequence', {
    projectId,
    expectedRevision: p.revision,
    sequenceId: target,
    pageIds: ids,
    index: 2
  })
  assert.deepEqual(p.order, ids)
  assert.deepEqual(p.slideGroups[0].order, ids)
})

test('sequence rules reject conflicting or invalid edits without changing other presentations', async () => {
  let p = await call('create_project', { title: '순서 규칙' })
  const projectId = p.id
  for (let i = 1; i < 4; i++)
    p = await call('add_page', { projectId, expectedRevision: p.revision, title: `장 ${i}` })
  const [a, b, c, d] = p.order
  p = await call('save_sequence', { projectId, expectedRevision: p.revision, name: 'A사', order: [a, b, c] })
  const aId = p.slideGroups[0].id
  p = await call('save_sequence', { projectId, expectedRevision: p.revision, name: 'B사', order: [d, b] })
  const bId = p.slideGroups[0].id
  const rules = { required: [b], excluded: [d], fixed: [{ pageId: a, position: 0 }] }
  p = await call('set_sequence_rules', { projectId, expectedRevision: p.revision, sequenceId: aId, rules })
  const before = p.revision
  await call(
    'set_sequence_rules',
    { projectId, expectedRevision: before, sequenceId: aId, rules: { ...rules, excluded: [b, d] } },
    400
  )
  await call(
    'insert_pages_into_sequence',
    { projectId, expectedRevision: before, sequenceId: aId, pageIds: [d], index: 1 },
    400
  )
  p = await call('load_sequence', { projectId, expectedRevision: before, sequenceId: aId })
  await call('set_order', { projectId, expectedRevision: p.revision, order: [b, a, c] }, 400)
  await call('set_order', { projectId, expectedRevision: p.revision, order: [a, c] }, 400)
  p = await call('set_order', { projectId, expectedRevision: p.revision, order: [a, c, b] })
  assert.deepEqual(p.slideGroups.find((s) => s.id === bId).order, [d, b])
  assert.deepEqual(p.slideGroups.find((s) => s.id === aId).rules, rules)
})

test('the sequence dialog only shows applied restrictions and releases them individually', async (t) => {
  let p = await call('create_project', { title: '규칙 화면' })
  const projectId = p.id
  p = await call('add_page', { projectId, expectedRevision: p.revision, title: '두 번째' })
  const required = [p.order[0]]
  p = await call('set_sequence_rules', {
    projectId,
    expectedRevision: p.revision,
    sequenceId: null,
    rules: { required, excluded: [], fixed: [{ pageId: p.order[0], position: 0 }] }
  })
  await call('set_order', { projectId, expectedRevision: p.revision, order: p.order.toReversed() }, 400)
  const browser = await chromium.launch({
    channel: existsSync(chromium.executablePath()) ? 'chromium' : 'chrome'
  })
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1100, height: 820 } })
  await page.goto(root + '/p/' + projectId)
  await page.waitForFunction(() => document.querySelector('canvas')?.width > 300)
  await page.getByRole('button', { name: /^전체 슬라이드/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: '그룹 관리', exact: true }).click()
  assert.equal(await page.getByRole('button', { name: '기본 그룹 규칙' }).count(), 0)
  await page.getByText('적용된 규칙 2개').click()
  const saved = page.waitForResponse((r) => isCommand(r.request(), 'set_sequence_rules') && r.ok())
  await page.getByRole('button', { name: /1번 고정 해제$/ }).click()
  await saved
  await page.getByText('적용된 규칙 1개').waitFor()
  p = await call('get_project', { projectId })
  assert.deepEqual(p.defaultRules, { required, excluded: [], fixed: [] })
  await call('set_order', { projectId, expectedRevision: p.revision, order: p.order.toReversed() })
})

test('prerequisite and companion checks report missing slides and enforce ordering atomically', async () => {
  let p = await call('create_project', { title: '설명' })
  const projectId = p.id,
    explanation = p.order[0]
  p = await call('add_page', { projectId, expectedRevision: p.revision, title: '결과' })
  const result = p.order[1]
  p = await call('add_page', { projectId, expectedRevision: p.revision, title: '부록' })
  const companion = p.order[2]
  p = await call('set_order', { projectId, expectedRevision: p.revision, order: [result] })
  p = await call('set_page_dependencies', {
    projectId,
    expectedRevision: p.revision,
    pageId: result,
    requires: [explanation],
    companions: [companion]
  })
  const revision = p.revision
  const report = await call('inspect_sequence', { projectId })
  assert.equal(report.additionalRequiredCount, 1)
  assert.deepEqual(report.missingRequired, [explanation])
  assert.deepEqual(report.missingCompanions, [companion])
  assert.deepEqual((await call('get_project', { projectId })).order, [result])
  await call(
    'set_page_dependencies',
    { projectId, expectedRevision: revision, pageId: explanation, requires: [result], companions: [] },
    400
  )
  await call(
    'set_page_dependencies',
    {
      projectId,
      expectedRevision: revision,
      pageId: result,
      requires: [explanation, explanation],
      companions: []
    },
    400
  )
  await call('set_order', { projectId, expectedRevision: revision, order: [result, explanation] }, 400)
  await call(
    'set_sequence_rules',
    {
      projectId,
      expectedRevision: revision,
      sequenceId: null,
      rules: { required: [], excluded: [explanation], fixed: [] }
    },
    400
  )
  assert.equal((await call('get_project', { projectId })).revision, revision)
  p = await call('set_order', { projectId, expectedRevision: revision, order: [explanation, result] })
  assert.deepEqual(p.order, [explanation, result])
  const warning = await call('inspect_sequence', { projectId })
  assert.equal(warning.additionalRequiredCount, 0)
  assert.deepEqual(warning.missingCompanions, [companion])
})

test('workspace authoring skill reads leave project and slide revisions unchanged', async () => {
  const project = await call('create_project', { title: '작성 지침' })
  const projectId = project.id, pageId = project.order[0], skillId = 'repository:portfolio-case-study'
  const original = await call('get_page', { projectId, pageId })
  const list = await call('list_authoring_skills', { query: 'portfolio-case-study' })
  assert.ok(list.some((skill) => skill.id === skillId && skill.scope === 'shared'))
  assert.ok(list.every((skill) => !Object.hasOwn(skill, 'body')))
  const { skill } = await call('get_authoring_skill', { skillId })
  assert.equal(skill.id, skillId)
  assert.match(skill.hash, /^[a-f0-9]{64}$/)
  await call('set_authoring_skill', { projectId, pageId, expectedRevision: project.revision, mode: 'skill', skillId }, 404)
  assert.deepEqual(await call('get_project', { projectId }), project)
  assert.deepEqual(await call('get_page', { projectId, pageId }), original)
})

test('locked artboards remain fixed through alignment and reject direct movement', async () => {
  let p = await call('create_project', { title: '잠금 대지' })
  const projectId = p.id
  for (let i = 0; i < 3; i++)
    p = await call('add_page', { projectId, expectedRevision: p.revision, title: `장 ${i}` })
  const order = p.order.slice(),
    [a, b] = order
  p = await call('move_page', { projectId, expectedRevision: p.revision, pageId: a, x: 350, y: 75 })
  p = await call('set_pages_locked', {
    projectId,
    expectedRevision: p.revision,
    pageIds: [a, b],
    locked: true
  })
  const locked = p.pages.filter((c) => c.locked).map(({ id, x, y }) => ({ id, x, y }))
  await call('move_page', { projectId, expectedRevision: p.revision, pageId: a, x: 0, y: 0 }, 400)
  p = await call('arrange_pages', { projectId, expectedRevision: p.revision })
  assert.deepEqual(
    p.pages.filter((c) => c.locked).map(({ id, x, y }) => ({ id, x, y })),
    locked
  )
  assert.deepEqual(p.order, order)
  for (const c of p.pages.filter((item) => !item.locked))
    for (const l of locked) assert.ok(Math.abs(c.x - l.x) >= 320 || Math.abs(c.y - l.y) >= 195)
  p = await call('set_pages_locked', { projectId, expectedRevision: p.revision, pageIds: [a], locked: false })
  p = await call('arrange_pages', { projectId, expectedRevision: p.revision })
  assert.notDeepEqual([p.pages.find((c) => c.id === a).x, p.pages.find((c) => c.id === a).y], [350, 75])
})

test('backup restores a separate project and rejects damaged input', async () => {
  const original = await call('create_project', { title: '백업 대상' })
  const backup = await call('create_backup', { projectId: original.id })
  const bytes = await download(root, backup.fileId)
  assert.match(bytes.subarray(0, 100).toString('latin1'), /^openpacket-backup 2 [a-f0-9]{64} \d+\n/)
  const { projectId } = await call('restore_backup', { fileId: await upload(root, bytes) })
  assert.notEqual(projectId, original.id)
  const copy = await call('get_project', { projectId })
  assert.equal(copy.title, original.title)
  assert.notEqual(copy.order[0], original.order[0])
  const broken = bytes.slice()
  broken[broken.length - 8] ^= 1
  await call('restore_backup', { fileId: await upload(root, broken) }, 400)
})

test('partial proposal approval applies only selected slides in one revision and rejects stale changes', async () => {
  let p = await call('create_project', { title: '승인' })
  const projectId = p.id
  for (let i = 1; i < 5; i++)
    p = await call('add_page', { projectId, expectedRevision: p.revision, title: `원본 ${i}` })
  const changes = p.pages.map((page, index) => ({
    id: `change-${index}`,
    pageId: page.id,
    expectedVersion: page.version,
    dependsOn: index === 1 ? ['change-0'] : [],
    title: `변경 ${index}`
  }))
  p = await call('create_change_proposal', { projectId, expectedRevision: p.revision, changes })
  const proposalId = p.proposals[0].id,
    before = p.revision
  await call(
    'apply_change_proposal',
    { projectId, expectedRevision: before, proposalId, changeIds: ['change-1'] },
    409
  )
  assert.equal((await call('get_project', { projectId })).revision, before)
  p = await call('apply_change_proposal', {
    projectId,
    expectedRevision: before,
    proposalId,
    changeIds: ['change-0', 'change-1']
  })
  assert.equal(p.revision, before + 1)
  assert.deepEqual(
    p.pages.map((page) => page.title),
    ['변경 0', '변경 1', '원본 2', '원본 3', '원본 4']
  )
  const next = [
    { id: 'later', pageId: p.pages[2].id, expectedVersion: p.pages[2].version, dependsOn: [], title: '충돌' }
  ]
  p = await call('create_change_proposal', { projectId, expectedRevision: p.revision, changes: next })
  const staleProposal = p.proposals.at(-1).id
  p = await call('patch_page', {
    projectId,
    expectedRevision: p.revision,
    pageId: p.pages[2].id,
    title: '다른 수정'
  })
  await call(
    'apply_change_proposal',
    { projectId, expectedRevision: p.revision, proposalId: staleProposal, changeIds: ['later'] },
    409
  )
  assert.equal((await call('get_project', { projectId })).pages[2].title, '다른 수정')
})

test('presentation previews and comparisons resolve each company independently', async () => {
  let p = await call('create_project', { title: '기업별 화면' })
  const projectId = p.id,
    pageId = p.order[0]
  p = await call('patch_page', {
    projectId,
    expectedRevision: p.revision,
    pageId,
    operations: [
      {
        op: 'set',
        part: 'html',
        text: '<h1 data-element-id="headline">원본</h1><p data-common-key="contact">-</p><span data-template="page-number">?</span>'
      }
    ]
  })
  const version = p.pages[0].version
  p = await call('save_sequence', { projectId, expectedRevision: p.revision, name: 'A사' })
  const a = p.slideGroups[0].id
  p = await call('save_sequence', { projectId, expectedRevision: p.revision, name: 'B사' })
  const b = p.slideGroups[0].id
  p = await call('set_common_value', {
    projectId,
    expectedRevision: p.revision,
    key: 'contact',
    value: 'hello@example.com'
  })
  p = await call('set_sequence_text', {
    projectId,
    expectedRevision: p.revision,
    sequenceId: a,
    pageId,
    elementId: 'headline',
    sourceVersion: version,
    text: 'A사 결과'
  })
  p = await call('set_sequence_text', {
    projectId,
    expectedRevision: p.revision,
    sequenceId: b,
    pageId,
    elementId: 'headline',
    sourceVersion: version,
    text: 'B사 과정'
  })
  p = await call('load_sequence', { projectId, expectedRevision: p.revision, sequenceId: a })
  const rendered = await call('get_presentation_page', { projectId, pageId, revision: p.revision })
  assert.match(rendered.html, /A사 결과/)
  assert.match(rendered.html, /hello@example.com/)
  assert.match((await call('get_page', { projectId, pageId })).html, /원본/)
  const presentations = await call('compare_presentations', { projectId, revision: p.revision })
  assert.equal(presentations.find((item) => item.name === 'A사').content[pageId].headline, 'A사 결과')
  assert.equal(presentations.find((item) => item.name === 'B사').content[pageId].headline, 'B사 과정')
  p = await call('patch_page', { projectId, expectedRevision: p.revision, pageId, title: '원본 변경' })
  await call('get_presentation_page', { projectId, pageId, revision: p.revision }, 400)
})
