// Benchmark the real 300-page board and its real thumbnail endpoint in an isolated database.
import { chromium } from 'playwright'
import { artboardSize } from '../src/lib/page-format.ts'
import { isCommand } from '../tests/commands.mjs'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'

const dir = await mkdtemp(join(tmpdir(), 'portfolio-bench-'))
const finder = createServer().listen(0, '127.0.0.1')
await once(finder, 'listening')
const port = finder.address().port
finder.close()
const origin = `http://127.0.0.1:${port}`
const server = spawn(process.execPath, ['build'], {
  env: { ...process.env, PORT: String(port), ORIGIN: origin, OPENPACKET_DATA: dir, HOST: '127.0.0.1', OPENPACKET_SAMPLES: 'on', OPENPACKET_LLM: 'off' },
  stdio: ['ignore', 'ignore', 'pipe']
})
let browser, db, serverErrors = ''
server.stderr.on('data', (chunk) => { serverErrors += chunk.toString().slice(-5000) })
try {
  let ready = false
  for (let i = 0; i < 100; i++) {
    if ((await fetch(origin).catch(() => null))?.ok) { ready = true; break }
    if (server.exitCode !== null) break
    await delay(100)
  }
  if (!ready) throw Error(`서버를 시작하지 못했습니다: ${serverErrors}`)
  db = new DatabaseSync(join(dir, 'default', 'portfolio.sqlite'))
  const row = db.prepare('SELECT data FROM projects ORDER BY updated DESC LIMIT 1').get()
  if (!row) throw Error('벤치마크 예제 프로젝트가 없습니다.')
  const p = JSON.parse(String(row.data)), seed = p.pages.slice()
  if (!seed.length) throw Error('벤치마크 예제 장이 없습니다.')
  // Generate real thumbnails through the same scoped endpoint the board uses, not fake image data.
  const seedStart = performance.now()
  for (const card of seed) {
    const query = new URLSearchParams({projectId:p.id, revision:String(p.revision), pageId:card.id})
    const response = await fetch(`${origin}/api/thumb/${card.version}?${query}`)
    if (!response.ok) throw Error(`원본 썸네일 생성 실패 (version ${card.version}, HTTP ${response.status})`)
    if (!(await response.arrayBuffer()).byteLength) throw Error('빈 썸네일입니다.')
  }
  const seedMs = Math.round(performance.now() - seedStart)
  const clone = db.prepare('INSERT INTO versions(source,wiki) SELECT source,wiki FROM versions WHERE version=?')
  const copyThumb = db.prepare('INSERT INTO thumbnail_cache(version,width,height,scale,bytes,used) SELECT ?,width,height,scale,bytes,used FROM thumbnail_cache WHERE version=?')
  const wiki = db.prepare('UPDATE versions SET wiki=? WHERE version=?')
  const getWiki = db.prepare('SELECT wiki FROM versions WHERE version=?')
  const hasSet = db.prepare('SELECT 1 FROM asset_version_sets WHERE version=?')
  const copySet = db.prepare('INSERT INTO asset_version_sets VALUES(?)')
  const copyRefs = db.prepare('INSERT INTO version_assets SELECT ?,hash FROM version_assets WHERE version=?')
  db.exec('BEGIN IMMEDIATE')
  try {
    p.pages = Array.from({ length: 300 }, (_, i) => {
      const original = seed[i % seed.length], id = `bench-${i}`
      const version = Number(clone.run(original.version).lastInsertRowid)
      copyThumb.run(version, original.version)
      const article = JSON.parse(String(getWiki.get(version).wiki)); article.id = id
      wiki.run(JSON.stringify(article), version)
      if (hasSet.get(original.version)) { copySet.run(version); copyRefs.run(version, original.version) }
      return { ...original, id, version, x: (i % 20) * 372, y: Math.floor(i / 20) * 238 }
    })
    p.order = p.pages.map((card) => card.id)
    p.slideGroups = []; delete p.activeGroupId; delete p.baseOrder; delete p.stacks
    delete p.defaultOverrides; delete p.commonValues; delete p.coverPageId; delete p.defaultNumberCover
    const data = JSON.stringify(p)
    db.prepare('UPDATE projects SET data=? WHERE id=?').run(data, p.id)
    const changed = db.prepare('UPDATE history SET data=? WHERE project=? AND revision=?').run(data, p.id, p.revision)
    if (Number(changed.changes) !== 1) throw Error('벤치마크 이력을 갱신하지 못했습니다.')
    db.exec('COMMIT')
  } catch (error) { db.exec('ROLLBACK'); throw error }
  db.close(); db = undefined
  // Catch fixture/revision mismatches before measuring the browser.
  const sample = p.pages[0], query = new URLSearchParams({projectId:p.id, revision:String(p.revision), pageId:sample.id})
  const scoped = await fetch(`${origin}/api/thumb/${sample.version}?${query}`)
  if (!scoped.ok || !(await scoped.arrayBuffer()).byteLength) throw Error(`벤치마크 썸네일 경로 실패: ${scoped.status}`)
  browser = await chromium.launch({ channel: existsSync(chromium.executablePath()) ? 'chromium' : 'chrome' })
  const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1440, height: 940 } })
  const failedThumbs = []
  page.on('response', (response) => { if (response.url().includes('/api/thumb/') && !response.ok()) failedThumbs.push(`${response.status()} ${response.url()}`) })
  await page.addInitScript(() => {
    window.bench = { decoded: new Set(), decodeCalls: 0, active: 0, maxActive: 0, firstCanvasPaint: null,
      decodedBytes: 0, peakDecodedBytes: 0, releases: 0 }
    // Count only live decoded board bitmaps. Closing a cached bitmap releases its RGBA bytes.
    const decode = window.createImageBitmap.bind(window)
    window.createImageBitmap = async (...args) => {
      const bench = window.bench
      bench.decodeCalls++
      bench.active++
      bench.maxActive = Math.max(bench.maxActive, bench.active)
      try {
        const bitmap = await decode(...args)
        bench.decoded.add(bitmap)
        bench.decodedBytes += bitmap.width * bitmap.height * 4
        bench.peakDecodedBytes = Math.max(bench.peakDecodedBytes, bench.decodedBytes)
        return bitmap
      } finally {
        bench.active--
      }
    }
    const release = ImageBitmap.prototype.close
    ImageBitmap.prototype.close = function () {
      const bench = window.bench
      if (bench.decoded.delete(this)) {
        bench.decodedBytes -= this.width * this.height * 4
        bench.releases++
      }
      return release.call(this)
    }
    const fill = CanvasRenderingContext2D.prototype.fillRect
    CanvasRenderingContext2D.prototype.fillRect = function (...args) {
      if (this.canvas.getAttribute('aria-label') === '슬라이드 대지' && window.bench.firstCanvasPaint === null) window.bench.firstCanvasPaint = performance.now()
      return fill.apply(this, args)
    }
  })
  const runs = []
  for (let run = 1; run <= 3; run++) {
  const navigationStart = performance.now()
  await page.goto(`${origin}/p/${p.id}`, {waitUntil:'domcontentloaded'})
  await page.waitForFunction(() => window.bench.firstCanvasPaint !== null)
  const firstPaintMs = await page.evaluate(() => window.bench.firstCanvasPaint)
  const firstNavigationMs = Math.round(performance.now() - navigationStart)
  await delay(400)
  const initialDecoded = await page.evaluate(() => window.bench.decoded.size)
  // Overview tiles are downsampled. Only work started before the initial fit may still be full size.
  const initialLarge = await page.evaluate(() => [...window.bench.decoded].filter(image => Math.max(image.width, image.height) > 240).length)
  if (initialLarge > 4) throw Error(`저배율에서 큰 썸네일을 너무 많이 디코딩했습니다: ${initialLarge}`)
  const zoom = page.getByRole('button', {name:'확대'}), fit = page.getByRole('button',{name:'전체 맞춤'})
  const coldStart = performance.now()
  for (let i = 0; i < 9; i++) await zoom.click()
  await page.waitForFunction(() => window.bench.decoded.size > 1 && window.bench.active === 0, null, {timeout:30000})
  await page.waitForLoadState('networkidle', {timeout:30000})
  const coldZoomMs = Math.round(performance.now() - coldStart)
  const coldDecoded = await page.evaluate(() => window.bench.decoded.size)
  const coldDecodeCalls = await page.evaluate(() => window.bench.decodeCalls)
  const maxConcurrentDecodes = await page.evaluate(() => window.bench.maxActive)
  await fit.click()
  const warmStart = performance.now()
  for (let i = 0; i < 9; i++) await zoom.click()
  await page.waitForLoadState('networkidle', {timeout:30000})
  await page.waitForFunction(() => window.bench.active === 0, null, {timeout:30000})
  const warmZoomMs = Math.round(performance.now() - warmStart)
  const warmDecoded = await page.evaluate(() => window.bench.decoded.size)
  const warmDecodeCalls = await page.evaluate(() => window.bench.decodeCalls)
  // Traverse the board at thumbnail scale to exercise eviction and bitmap release.
  const canvas = page.locator('canvas[aria-label="슬라이드 대지"]')
  for (let step = 0; step < 18; step++) {
    await canvas.dispatchEvent('wheel', { deltaX: step % 6 === 5 ? -3000 : 500, deltaY: step % 6 === 5 ? 700 : 0, bubbles:true, cancelable:true })
    await delay(180)
  }
  await page.waitForFunction(() => window.bench.active === 0, null, {timeout:30000})
  await page.getByRole('button', { name: '대지 크기', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('적용 범위').selectOption('current')
  await dialog.getByLabel('크기 프리셋').selectOption('a4')
  await dialog.getByRole('button', { name: '취소', exact: true }).click()
  await page.getByTitle('선택한 슬라이드에 맞춤').click()
  await page.locator('.focused iframe').waitFor({timeout:15000})
  const iframeCount = await page.locator('.focused iframe').count()
  const response = await fetch(`${origin}/api/execute`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'get_project',args:{projectId:p.id}})})
  const {data: current} = await response.json()
  const unchangedOrder = JSON.stringify(current.order) === JSON.stringify(p.order)
  if (iframeCount !== 1 || maxConcurrentDecodes > 4 || !unchangedOrder || failedThumbs.length) throw Error(`대지 검증 실패: ${JSON.stringify({iframeCount,maxConcurrentDecodes,unchangedOrder,failedThumbs})}`)
  await fit.click()
  const frames = await page.evaluate(async () => {
    const canvas = document.querySelector('canvas'), rect = canvas.getBoundingClientRect(), samples = []
    let last = 0
    for (let i=0;i<150;i++) {
      const stamp = await new Promise(requestAnimationFrame)
      if(i>10) samples.push(stamp-last)
      last=stamp
      canvas.dispatchEvent(new WheelEvent('wheel',{clientX:rect.left+rect.width/2,clientY:rect.top+rect.height/2,deltaY:i%60<30?-4:4,ctrlKey:true,cancelable:true}))
    }
    samples.sort((a,b)=>a-b)
    return {count:samples.length,medianMs:samples[Math.floor(samples.length/2)],p95Ms:samples[Math.floor(samples.length*0.95)],over25ms:samples.filter((x)=>x>25).length}
  })
  await page.waitForFunction(() => window.bench.active === 0, null, {timeout:30000})
  const memory = await page.evaluate(() => ({currentBytes:window.bench.decodedBytes,peakBytes:window.bench.peakDecodedBytes,releases:window.bench.releases}))
  const result={run,pages:300,seedThumbnails:seed.length,seedMs,firstPaintMs,firstNavigationMs,initialDecoded,initialLarge,coldZoomMs,coldDecoded,warmZoomMs,warmDecoded,decodeCallsCold:coldDecodeCalls,decodeCallsRevisit:warmDecodeCalls-coldDecodeCalls,maxConcurrentDecodes,decodedMemory:memory,cacheBudgetBytes:32*1024*1024,unchangedOrder,iframeCount,frames}
  runs.push(result)
  console.log(JSON.stringify(result))
  }
  // Include the lazy worker download, layout, atomic save and fit in the cold timing.
  await page.locator('.tile').first().click({ modifiers: ['Shift'] })
  await page.getByRole('button', { name: '전체 선택', exact: true }).click()
  await page.getByRole('button', { name: '배치', exact: true }).click()
  await page.getByRole('button', { name: '자동 정렬', exact: true }).click()
  const arranged = page.waitForResponse(r => isCommand(r.request(), 'move_pages') && r.ok())
  const startLayout = performance.now()
  await page.getByRole('button', { name: '300장 정렬', exact: true }).click()
  const { data: updated } = await (await arranged).json()
  await page.getByRole('region', { name: '자동 정렬' }).waitFor({ state: 'hidden' })
  const layoutMs = Math.round(performance.now() - startLayout)
  if (updated.revision !== p.revision + 1 || JSON.stringify(updated.order) !== JSON.stringify(p.order))
    throw Error('자동 정렬 후 발표 순서나 저장 횟수가 다릅니다.')
  const bounds = updated.pages.map(card => ({ x: card.x, y: card.y, ...artboardSize(updated, card) }))
  const overlap = bounds.some((a, i) => bounds.slice(0, i).some(b =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height))
  if (overlap) throw Error('자동 정렬 후 대지가 겹칩니다.')
  console.log(JSON.stringify({ layoutMs, pages: updated.pages.length, overlap, unchangedOrder: true }))
  if (runs.some(run => run.decodedMemory.peakBytes > 32*1024*1024)) throw Error('디코딩된 썸네일 바이트가 32MiB 상한을 초과했습니다.')
} finally {
  db?.close()
  await browser?.close()
  server.kill('SIGKILL')
  await rm(dir,{recursive:true,force:true})
}
