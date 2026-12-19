import { command, isCommand } from './commands.mjs'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
let origin, dir, server, browser
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'board-filter-group-'))
  const finder = createServer().listen(0, '127.0.0.1')
  await once(finder, 'listening')
  const port = finder.address().port
  finder.close()
  origin = `http://127.0.0.1:${port}`
  server = spawn(process.execPath, ['build'], {
    env: {
      ...process.env,
      PORT: String(port),
      ORIGIN: origin,
      HOST: '127.0.0.1',
      OPENPACKET_DATA: dir,
      OPENPACKET_SAMPLES: 'off',
      OPENPACKET_LLM: 'off'
    },
    stdio: 'ignore'
  })
  for (let i = 0; i < 100; i++) {
    if ((await fetch(origin).catch(() => null))?.ok) break
    await delay(100)
  }
  browser = await chromium.launch({ channel: existsSync(chromium.executablePath()) ? 'chromium' : 'chrome' })
})
after(async () => {
  await browser?.close()
  server?.kill('SIGKILL')
  await rm(dir, { recursive: true, force: true })
})
const call = (...args) => command(origin, ...args)
async function fixture() {
  let p = await call('create_project', { title: '그룹 표지' })
  const projectId = p.id
  for (let i = 1; i < 5; i++)
    p = await call('add_page', { projectId, expectedRevision: p.revision, title: `그룹 사례 ${i}` })
  const ids = p.pages.map((c) => c.id)
  p = await call('set_order', { projectId, expectedRevision: p.revision, order: ids.slice(1, 4) })
  return { p, projectId, ids }
}
const button = (page, name) => page.getByRole('button', { name, exact: true })
const openSelection = async (page) => {
  if (!(await page.getByRole('group', { name: '여러 장 선택' }).count()))
    await page
      .locator('.tile')
      .first()
      .click({ modifiers: ['Shift'] })
}
const openGroups = async (page) => {
  await openSelection(page)
  await button(page, '대지 묶음').click()
}
test('moving a collapsed stack preserves all five relative positions and order', async () => {
  let { p, projectId, ids } = await fixture()
  p = await call('create_board_group', {
    projectId,
    expectedRevision: p.revision,
    name: '작업 사례',
    pageIds: ids
  })
  const initial = p.pages.map(({ id, x, y }) => ({ id, x, y })),
    order = [...p.order]
  const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1300, height: 900 } })
  try {
    await page.goto(`${origin}/p/${projectId}`)
    await page.locator('canvas').waitFor()
    await openGroups(page)
    let response = page.waitForResponse((r) => isCommand(r.request(), 'set_board_group_collapsed') && r.ok())
    await page.getByRole('button', { name: '접기', exact: true }).click()
    await response
    await page.getByRole('button', { name: '전체 맞춤' }).click()
    const box = await page.locator('canvas').boundingBox(),
      x = box.x + box.width / 2,
      y = box.y + box.height / 2 - 18 + 18 * 1.2
    response = page.waitForResponse((r) => isCommand(r.request(), 'move_pages') && r.ok(), { timeout: 10000 })
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 50, y + 30, { steps: 5 })
    await page.mouse.up()
    await response
    p = await call('get_project', { projectId })
    const dx = p.pages[0].x - initial[0].x,
      dy = p.pages[0].y - initial[0].y
    assert.ok(dx !== 0 && dy !== 0)
    assert.deepEqual(
      p.pages.map(({ id, x, y }) => ({ id, x, y })),
      initial.map((c) => ({ ...c, x: c.x + dx, y: c.y + dy }))
    )
    assert.deepEqual(p.order, order)
    await openGroups(page)
    response = page.waitForResponse((r) => isCommand(r.request(), 'set_board_group_collapsed') && r.ok())
    await page.getByRole('button', { name: '펼치기', exact: true }).click()
    await response
    p = await call('get_project', { projectId })
    assert.equal(p.stacks[0].collapsed, false)
    assert.deepEqual(p.order, order)
    assert.deepEqual(
      p.pages.map(({ id, x, y }) => ({ id, x, y })),
      initial.map((c) => ({ ...c, x: c.x + dx, y: c.y + dy }))
    )
  } finally {
    await page.close()
  }
})

test('zoom retains selection, coordinates and locks', async () => {
  let { p, projectId, ids } = await fixture()
  p = await call('set_pages_locked', {
    projectId,
    expectedRevision: p.revision,
    pageIds: [ids[1]],
    locked: true
  })
  const before = p.pages.map(({ id, x, y, locked }) => ({ id, x, y, locked: !!locked })),
    order = [...p.order]
  const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1300, height: 900 } })
  try {
    await page.goto(`${origin}/p/${projectId}`)
    await page.waitForFunction(() => document.querySelector('canvas')?.width > 300)
    await openSelection(page)
    const tile = page.locator('.tile').first()
    const canvas = await page.locator('canvas').boundingBox()
    const z = Math.min(
      1.2,
      (canvas.width - 72) / (3 * 372 + 294),
      (canvas.height - 105) / (238 + (294 * 9) / 16 + 36)
    )
    const left = canvas.x + (canvas.width - (3 * 372 + 294) * z) / 2
    const top = canvas.y + (canvas.height - 36 - (238 + (294 * 9) / 16 - 36) * z) / 2
    await page.keyboard.down('Shift')
    await page.mouse.click(left + 110 * z, top + (238 + 80) * z)
    await page.keyboard.up('Shift')
    await button(page, '확대').click()
    await button(page, '축소').click()
    await page.getByText('2장 선택', { exact: true }).waitFor()
    assert.equal(await tile.getAttribute('aria-pressed'), 'true')
    p = await call('get_project', { projectId })
    assert.deepEqual(
      p.pages.map(({ id, x, y, locked }) => ({ id, x, y, locked: !!locked })),
      before
    )
    assert.deepEqual(p.order, order)
  } finally {
    await page.close()
  }
})

test('zoom uses native canvas HTML when available and preserves drag and the sandboxed fallback', async () => {
  let project = await call('create_project', { title: '확대 미리보기' })
  const projectId = project.id
  const pageId = project.order[0]
  project = await call('patch_page', {
    projectId, pageId, expectedRevision: project.revision,
    operations: [{ op: 'set', part: 'html', text: '<h1>확대할 슬라이드</h1>' }]
  })
  const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1300, height: 900 } })
  try {
    await page.addInitScript(() => {
      const prototype = CanvasRenderingContext2D.prototype
      const draw = prototype.drawElementImage
      if (typeof draw !== 'function') return
      window.slidePaints = 0
      prototype.drawElementImage = function (element, ...args) {
        const result = draw.call(this, element, ...args)
        if (element instanceof HTMLIFrameElement) window.slidePaints++
        return result
      }
    })
    await page.goto(`${origin}/p/${projectId}`)
    await page.waitForFunction(() => document.querySelector('main canvas')?.width > 300)
    const canvas = await page.locator('main canvas').boundingBox()
    const x = canvas.x + canvas.width / 2
    const y = canvas.y + canvas.height / 2
    const native = await page.locator('main canvas').getAttribute('content') === 'drawable'
    const frameSelector = native ? 'main canvas iframe' : '.board-preview iframe'
    assert.equal(await page.locator('main iframe').count(), 0)
    await page.mouse.move(x, y)
    await page.mouse.wheel(0, -350)
    const iframe = page.locator(frameSelector)
    await iframe.waitFor()
    assert.equal(await iframe.getAttribute('sandbox'), native ? 'allow-same-origin' : 'allow-scripts')
    assert.equal(await page.locator('main iframe').count(), 1)
    const heading = page.frameLocator(frameSelector).locator('h1')
    assert.equal(await heading.textContent(), '확대할 슬라이드')
    await page.waitForFunction(({ x, y, native }) => {
      const canvas = document.querySelector('main canvas')
      const box = canvas.getBoundingClientRect()
      const ratio = canvas.width / box.width
      return document.elementFromPoint(x, y) === canvas && (native
        ? window.slidePaints > 0
        : canvas.getContext('2d').getImageData((x - box.x) * ratio, (y - box.y) * ratio, 1, 1).data[3] === 0)
    }, { x, y, native })
    const move = page.waitForResponse((r) => isCommand(r.request(), 'move_page') && r.ok())
    await page.mouse.down()
    await page.mouse.move(x + 28, y + 20, { steps: 4 })
    await page.mouse.up()
    await move
    project = await call('get_project', { projectId })
    assert.ok(project.pages[0].x > 0 && project.pages[0].y > 0)

    await call('patch_page', {
      projectId, pageId, expectedRevision: project.revision,
      operations: [{ op: 'set', part: 'js', text: "document.querySelector('h1').textContent = '갱신된 슬라이드'" }]
    })
    const fallback = page.locator('.board-preview iframe')
    await page.frameLocator('.board-preview iframe').getByText('갱신된 슬라이드', { exact: true }).waitFor()
    assert.equal(await fallback.getAttribute('sandbox'), 'allow-scripts')
    assert.equal(await page.locator('main iframe').count(), 1)
    await button(page, '전체 맞춤').click()
    await fallback.waitFor({ state: 'detached' })
  } finally {
    await page.close()
  }
})

test('zoom renders an unselected slide and reuses its preview when zooming back in', async () => {
  let project = await call('create_project', { title: '대지 미리보기' })
  const projectId = project.id
  project = await call('patch_page', {
    projectId, pageId: project.order[0], expectedRevision: project.revision,
    operations: [{ op: 'set', part: 'html', text: '<h1>First slide source only</h1>' }]
  })
  project = await call('add_page', {
    projectId,
    expectedRevision: project.revision,
    title: '두 번째 장',
    html: '<h1>선택하지 않은 슬라이드</h1>'
  })
  const [first, second] = project.order
  const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1300, height: 900 } })
  let requests = 0
  let totalRequests = 0
  page.on('request', (request) => {
    if (!isCommand(request, 'get_presentation_page')) return
    totalRequests++
    if (request.postDataJSON().args.pageId === second) requests++
  })
  try {
    const response = await page.goto(`${origin}/p/${projectId}`)
    assert.ok(!(await response.text()).includes('First slide source only'))
    await page.waitForFunction(() => document.querySelector('main canvas')?.width > 300)
    const canvas = await page.locator('main canvas').boundingBox()
    const width = 372 + 294
    const zoom = Math.min(1.2, (canvas.width - 72) / width, (canvas.height - 105) / (165.375 + 36))
    const x = canvas.x + (canvas.width - width * zoom) / 2 + (372 + 147) * zoom
    const y = canvas.y + canvas.height / 2 - 18 + 18 * zoom
    await page.mouse.click(x, y)
    await page.locator(`#slide-${second}[aria-current=true]`).waitFor()
    await page.mouse.click(x - 372 * zoom, y)
    await page.locator(`#slide-${first}[aria-current=true]`).waitFor()
    assert.equal(totalRequests, 0)
    const heading = page.frameLocator('main iframe').getByText('선택하지 않은 슬라이드', { exact: true })
    const zoomToSecond = async () => {
      await page.mouse.move(x, y)
      await page.mouse.wheel(0, -740)
      await heading.waitFor({ state: 'attached' })
    }
    await zoomToSecond()
    assert.equal(await page.locator(`#slide-${first}`).getAttribute('aria-current'), 'true')
    assert.equal(requests, 1)
    await button(page, '전체 맞춤').click()
    await page.locator('main iframe').first().waitFor({ state: 'detached' })
    await zoomToSecond()
    assert.equal(requests, 1)
  } finally {
    await page.close()
  }
})

for (const script of ['', "document.querySelector('h1').dataset.ready = 'true'"]) {
  test(`selecting enlarged nodes keeps ${script ? 'scripted' : 'static'} preview documents mounted`, async () => {
    let project = await call('create_project', { title: '연속 미리보기' })
    const projectId = project.id
    const first = project.order[0]
    project = await call('patch_page', {
      projectId, pageId: first, expectedRevision: project.revision,
      operations: [
        { op: 'set', part: 'html', text: '<h1>First preview</h1>' },
        { op: 'set', part: 'js', text: script }
      ]
    })
    project = await call('add_page', {
      projectId, expectedRevision: project.revision,
      title: '두 번째 장', html: '<h1>Second preview</h1>', js: script
    })
    const second = project.order[1]
    const page = await browser.newPage({
      locale: 'ko-KR', viewport: { width: 1300, height: 900 }, deviceScaleFactor: 2
    })
    let requests = 0
    page.on('request', (request) => {
      if (isCommand(request, 'get_presentation_page')) requests++
    })
    try {
      await page.addInitScript(() => {
        const prototype = CanvasRenderingContext2D.prototype
        const draw = prototype.drawElementImage
        if (!draw) return
        prototype.drawElementImage = function (element, ...args) {
          const result = draw.call(this, element, ...args)
          if (element instanceof HTMLIFrameElement)
            window.lastCanvasPreview = element.contentDocument.querySelector('h1')?.textContent
          return result
        }
      })
      await page.goto(`${origin}/p/${projectId}`)
      await page.waitForFunction(() => document.querySelector('main canvas')?.width > 300)
      const canvas = page.locator('main canvas')
      const box = await canvas.boundingBox()
      const native = !script && (await canvas.getAttribute('content')) === 'drawable'
      const selector = native ? 'main canvas iframe' : '.board-preview iframe'
      const frames = page.locator(selector)
      await frames.nth(1).waitFor()
      for (let index = 0; index < 2; index++)
        await page.frameLocator(selector).nth(index).locator(script ? 'h1[data-ready]' : 'h1').waitFor()
      if (native) await page.waitForFunction(() => window.lastCanvasPreview === 'First preview')
      await page.evaluate(() => {
        window.removedPreviewFrames = 0
        new MutationObserver((records) => {
          for (const record of records)
            for (const node of record.removedNodes)
              if (node instanceof Element)
                window.removedPreviewFrames += node.matches('iframe') ? 1 : node.querySelectorAll('iframe').length
        }).observe(document.querySelector('main .board'), { childList: true, subtree: true })
      })
      const initialRequests = requests
      const zoom = 1.2
      const left = box.x + (box.width - (372 + 294) * zoom) / 2
      const y = box.y + box.height / 2 - 18 + 18 * zoom
      for (const [id, x, title] of [
        [second, 372 + 147, 'Second preview'],
        [first, 147, 'First preview'],
        [second, 372 + 147, 'Second preview']
      ]) {
        await page.mouse.click(left + x * zoom, y)
        await page.locator(`#slide-${id}[aria-current=true]`).waitFor()
        if (native) await page.waitForFunction((title) => window.lastCanvasPreview === title, title)
        else await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      }
      assert.equal(await page.evaluate(() => window.removedPreviewFrames), 0)
      assert.equal(await frames.count(), 2)
      assert.equal(requests, initialRequests)
    } finally {
      await page.close()
    }
  })
}

test('focused slide leaves the canvas visible until its HTML is ready', async () => {
  let project = await call('create_project', { title: '준비된 뒤 미리보기 표시' })
  const projectId = project.id
  project = await call('patch_page', {
    projectId, pageId: project.order[0], expectedRevision: project.revision,
    operations: [
      { op: 'set', part: 'html', text: '<h1>Preparing preview</h1>' },
      {
        op: 'set', part: 'js',
        text: "window.portfolioReady = new Promise((resolve) => { window.finishPreview = resolve }); document.querySelector('h1').dataset.waiting = 'true'"
      }
    ]
  })
  const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1300, height: 900 } })
  try {
    await page.goto(`${origin}/p/${projectId}`)
    await page.waitForFunction(() => document.querySelector('main canvas')?.width > 300)
    await page.getByTitle('선택한 슬라이드에 맞춤').click()
    const frame = page.locator('.focused iframe')
    await page.locator('.focused .page[inert]').waitFor({ state: 'attached' })
    const heading = page.frameLocator('.focused iframe').locator('h1[data-waiting]')
    await heading.waitFor({ state: 'attached' })
    assert.equal(await frame.evaluate((element) => getComputedStyle(element.parentElement).opacity), '0')
    await heading.evaluate((element) => element.ownerDocument.defaultView.finishPreview())
    await page.waitForFunction(() => {
      const frame = document.querySelector('.focused iframe')
      return frame && getComputedStyle(frame.parentElement).opacity === '1'
    })
  } finally {
    await page.close()
  }
})

test('the board zooms out to one third of its bounds fit and caps wheel zoom-in', async () => {
  let project = await call('create_project', { title: '배율 제한' })
  const projectId = project.id
  project = await call('add_page', { projectId, expectedRevision: project.revision, title: '끝 장' })
  let farX = 4000
  project = await call('move_page', {
    projectId, pageId: project.order[1], expectedRevision: project.revision, x: farX, y: 0
  })
  const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1300, height: 900 } })
  try {
    await page.goto(`${origin}/p/${projectId}`)
    const canvas = page.locator('main canvas')
    await page.waitForFunction(() => document.querySelector('main canvas')?.width > 300)
    const zoomIn = button(page, '확대'), zoomOut = button(page, '축소')
    const percent = page.locator('.zoom .percent')
    async function expectZoom(divisor = 1) {
      const width = (await canvas.boundingBox()).width
      const fit = Math.round(100 * (width - 72) / (farX + 294) / divisor)
      await percent.getByText(`${fit}%`, { exact: true }).waitFor()
      assert.equal(await zoomOut.isDisabled(), divisor > 1)
    }
    await expectZoom()
    const box = await canvas.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.wheel(0, -8000)
    await percent.getByText('1200%', { exact: true }).waitFor()
    assert.equal(await zoomIn.isDisabled(), true)
    await page.mouse.wheel(0, 8000)
    await expectZoom(3)
    farX = 8000
    await call('move_page', {
      projectId, pageId: project.order[1], expectedRevision: project.revision, x: farX, y: 0
    })
    const width = (await canvas.boundingBox()).width
    await page.waitForFunction((min) => {
      const out = document.querySelector('.zoom button')
      return out && !out.disabled && Number(document.querySelector('.zoom .percent span').textContent.replace('%','')) > min
    }, Math.round(100 * (width - 72) / (farX + 294) / 3))
    await page.mouse.wheel(0, 8000)
    await expectZoom(3)
    await page.getByRole('button', { name: '전체 맞춤' }).click()
    await expectZoom()
    await page.getByRole('button', { name: /^전체 슬라이드/ }).click()
    await button(page, '그룹 관리').click()
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    assert.equal(await dialog.getByText('그룹별 문구와 공통 값').count(), 0)
    assert.equal(await dialog.getByRole('button', { name: '새 그룹' }).count(), 1)
  } finally {
    await page.close()
  }
})

test('board toolbar selects all slides and restores focus on Escape', async () => {
  const { p, projectId } = await fixture()
  const page = await browser.newPage({
    locale: 'ko-KR',
    viewport: { width: 807, height: 788 },
    reducedMotion: 'reduce'
  })
  try {
    await page.goto(`${origin}/p/${projectId}`)
    await page.waitForFunction(() => document.querySelector('canvas')?.width > 300)
    const bar = page.getByRole('group', { name: '대지 도구' })
    assert.equal(await button(page, '슬라이드 선택').count(), 0)
    const names = button(page, '슬라이드 이름 표시')
    assert.equal(await names.getAttribute('aria-pressed'), 'false')
    await names.click()
    assert.equal(await button(page, '표시 필터').count(), 0)
    await page.getByTitle('선택한 슬라이드에 맞춤').click()
    await page.locator('.focused iframe').waitFor()
    await openSelection(page)
    await page.locator('.focused iframe').waitFor({ state: 'detached' })
    await button(page, '전체 선택').click()
    assert.equal(await names.getAttribute('aria-pressed'), 'true')
    assert.equal(await bar.getByRole('region').count(), 0)
    assert.equal(await page.locator('.tile[aria-pressed=true]').count(), 3)
    await button(page, '그룹에 삽입').focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press('Tab')
    assert.ok(await bar.getByRole('region').evaluate((node) => node.contains(document.activeElement)))
    assert.equal(await bar.getByRole('checkbox').count(), 0)
    await page.getByLabel('삽입할 그룹').focus()
    await page.keyboard.press('ArrowDown')
    assert.equal(await page.locator('.focused iframe').count(), 0)
    await page.keyboard.press('Escape')
    assert.ok(await button(page, '그룹에 삽입').evaluate((node) => document.activeElement === node))
    await button(page, '배치').click()
    await button(page, '목차').click()
    assert.equal(await bar.getByRole('region').count(), 0)
    await page.setViewportSize({ width: 320, height: 540 })
    await button(page, '대지 묶음').click()
    for (const el of [bar, bar.getByRole('region')]) {
      const box = await el.boundingBox()
      assert.ok(box.x >= 0 && box.x + box.width <= 320 && box.y >= 0 && box.y + box.height <= 540)
      assert.ok(await el.evaluate((node) => node.scrollWidth === node.clientWidth))
    }
    assert.equal((await call('get_project', { projectId })).revision, p.revision)
  } finally {
    await page.close()
  }
})

test('empty drag selects, Shift toggles a slide and Space pans without losing selection', async () => {
  const { projectId, p } = await fixture()
  const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 807, height: 788 } })
  try {
    await page.goto(`${origin}/p/${projectId}`)
    await page.waitForFunction(() => document.querySelector('canvas')?.width > 300)
    assert.equal(await page.getByRole('group', { name: '대지 도구' }).getByRole('region').count(), 0)
    const box = await page.locator('canvas').boundingBox()
    const z = (box.width - 72) / (3 * 372 + 294)
    const y = box.y + (box.height - 36 - (238 + (294 * 9) / 16 - 36) * z) / 2
    await page.mouse.move(box.x + 12, y - 26)
    await page.mouse.down()
    await page.mouse.move(box.x + 36 + 480 * z, y + 90 * z, { steps: 6 })
    await page.mouse.up()
    await page.getByText('2장 선택', { exact: true }).waitFor()
    await page.keyboard.down('Shift')
    await page.mouse.click(box.x + 36 + 480 * z, y + 90 * z)
    await page.keyboard.up('Shift')
    await page.getByText('1장 선택', { exact: true }).waitFor()
    assert.equal(await button(page, '대지 묶음').count(), 0)
    await page.keyboard.down('Space')
    await page.mouse.move(box.x + 12, box.y + 50)
    await page.mouse.down()
    await page.mouse.move(box.x + 82, box.y + 90, { steps: 3 })
    await page.mouse.up()
    await page.keyboard.up('Space')
    await page.getByText('1장 선택', { exact: true }).waitFor()
    // Only the translated second slide intersects this narrow rectangle.
    await page.mouse.move(box.x + 36 + 710 * z + 70, y + 40)
    await page.mouse.down()
    await page.mouse.move(box.x + 36 + 640 * z + 70, y + 40 + 60 * z, { steps: 3 })
    await page.mouse.up()
    await page.getByText('1장 선택', { exact: true }).waitFor()
    assert.equal(await page.locator('.tile').first().getAttribute('aria-pressed'), 'true')
    await page.keyboard.press('Escape')
    assert.equal(await page.getByRole('group', { name: '여러 장 선택' }).count(), 0)
    assert.equal((await call('get_project', { projectId })).revision, p.revision)
  } finally {
    await page.close()
  }
})

test('inspector only edits title and notes and library bulk add keeps the existing order', async () => {
  const { projectId, p, ids } = await fixture()
  const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 807, height: 788 } })
  try {
    await page.goto(`${origin}/p/${projectId}`)
    await page.waitForFunction(() => document.querySelector('canvas')?.width > 300)
    const requests = []
    page.on('request', (r) => {
      if (
        [
          'list_projects',
          'get_project',
          'get_wiki_summary',
          'get_page_evidence',
          'list_assets',
          'list_skill_files',
          'inspect_presentation_page'
        ].some((name) => isCommand(r, name))
      )
        requests.push(r.postDataJSON().name)
    })
    await button(page, '슬라이드 정보').click()
    const info = page.getByRole('complementary', { name: '페이지 정보' })
    await info.getByLabel('소개', { exact: true }).waitFor()
    assert.equal(await info.getByRole('textbox').count(), 2)
    assert.equal(await info.locator('select,details,[aria-label="정보 범위"]').count(), 0)
    assert.deepEqual(requests, [])
    assert.equal(await button(page, '변경안 검토').count(), 0)
    await button(page, '목차').click()
    await page.getByRole('button', { name: /^전체 슬라이드.*위키 검색/ }).click()
    assert.equal(await page.getByText('보관된 장만 보기').count(), 0)
    const result = page.waitForResponse((r) => isCommand(r.request(), 'search_memory'))
    await page.getByRole('dialog').getByLabel('위키 검색', { exact: true }).fill('그룹 사례 4')
    const searchResponse = await result
    assert.ok(searchResponse.ok(), await searchResponse.text())
    await page.locator('.lookup').first().waitFor()
    const before = await page.locator('.lookup').allTextContents()
    const extra = before
      .map((t) => p.pages.find((c) => c.title === t.trim()).id)
      .filter((id) => !p.order.includes(id))
    assert.ok(extra.includes(ids[4]))
    await button(page, '검색 결과 추가').click()
    const saved = page.waitForResponse((r) => isCommand(r.request(), 'set_order') && r.ok())
    await button(page, p.order.length + extra.length + '장 적용').click()
    await saved
    assert.deepEqual((await call('get_project', { projectId })).order, [...p.order, ...extra])
  } finally {
    await page.close()
  }
})

test('inserting a collapsed stack includes all its slides without duplicating the cover', async () => {
  let { p, projectId, ids } = await fixture()
  p = await call('save_sequence', {
    projectId,
    expectedRevision: p.revision,
    name: '그룹 B',
    order: [ids[0]]
  })
  p = await call('create_board_group', {
    projectId,
    expectedRevision: p.revision,
    name: '작업 묶음',
    pageIds: ids
  })
  p = await call('set_board_group_collapsed', {
    projectId,
    expectedRevision: p.revision,
    groupId: p.stacks[0].id,
    collapsed: true
  })
  const page = await browser.newPage({ locale: 'ko-KR' })
  try {
    await page.goto(`${origin}/p/${projectId}`)
    await page.waitForFunction(() => document.querySelector('canvas')?.width > 300)
    await openSelection(page)
    await page.getByText('5장 선택', { exact: true }).waitFor()
    await button(page, '배치').click()
    assert.equal(await button(page, '왼쪽 정렬').count(), 0)
    assert.equal(await button(page, '잠금 해제').count(), 0)
    await button(page, '그룹에 삽입').click()
    await page.getByLabel('삽입할 그룹').selectOption(p.slideGroups[0].id)
    await page.getByRole('spinbutton').fill('1')
    const saved = page.waitForResponse((r) => isCommand(r.request(), 'insert_pages_into_sequence') && r.ok())
    await button(page, '선택 항목 삽입').click()
    await saved
    const updated = await call('get_project', { projectId })
    assert.deepEqual(updated.slideGroups[0].order, [...ids.slice(1), ids[0]])
    assert.deepEqual(updated.order, p.order)
  } finally {
    await page.close()
  }
})

test('metadata drafts survive panel and page switches, save from the header and respect remote edits', async () => {
  const { projectId, p } = await fixture()
  const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1280, height: 800 } })
  try {
    await page.goto(`${origin}/p/${projectId}`)
    await page.waitForFunction(() => document.querySelector('canvas')?.width > 300)
    await button(page, '슬라이드 정보').click()
    const notes = page.getByLabel('소개', { exact: true })
    await notes.fill('작성 중인 소개')
    await button(page, '정보 닫기').click()
    await page.locator('.tile').nth(1).click()
    await button(page, '슬라이드 정보').click()
    await notes.fill('두 번째 소개')
    await page.locator('.tile').first().click()
    await page.locator('.right textarea').waitFor()
    await page.waitForFunction(() => document.querySelector('.right textarea')?.value === '작성 중인 소개')
    assert.equal((await call('get_project', { projectId })).revision, p.revision)
    await button(page, '정보 닫기').click()
    const saved = page.waitForResponse((r) => isCommand(r.request(), 'save_project') && r.ok())
    await button(page, '저장').click()
    await saved
    assert.equal((await call('get_page', { projectId, pageId: p.order[0] })).notes, '작성 중인 소개')
    assert.equal((await call('get_page', { projectId, pageId: p.order[1] })).notes, '두 번째 소개')
    await button(page, '슬라이드 정보').click()
    await notes.fill('로컬 메모')
    const current = await call('get_project', { projectId })
    // Another editor can save while the first has a draft. Automation must wait.
    const remote = await page.request.post(origin + '/api/execute', {
      headers: { 'X-OpenPacket-Source': 'editor' },
      data: {
        name: 'patch_page',
        args: {
          projectId,
          pageId: p.order[0],
          expectedRevision: current.revision,
          notes: '외부 수정'
        }
      }
    })
    assert.equal(remote.status(), 200, await remote.text())
    await page.getByText('편집 중 원본이 변경됐습니다.', { exact: false }).waitFor()
    assert.equal(await notes.inputValue(), '로컬 메모')
    await button(page, '입력 취소하고 최신 정보 보기').click()
    assert.equal(await notes.inputValue(), '외부 수정')
  } finally {
    await page.close()
  }
})

test('horizontal auto layout stacks adjacent presentation groups at the same start', async () => {
  let p = await call('create_project', { title: '그룹 정렬' })
  const projectId = p.id
  for (const title of ['첫 사례 1', '첫 사례 2', '첫 사례 3', '둘째 사례 1', '둘째 사례 2', '마무리']) {
    p = await call('add_page', { projectId, expectedRevision: p.revision, title })
  }
  const order = p.order
  for (const [name, ids] of [
    ['첫 사례', order.slice(1, 4)],
    ['둘째 사례', order.slice(4, 6)]
  ]) {
    p = await call('save_sequence', { projectId, expectedRevision: p.revision, name, order: ids })
  }
  const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1300, height: 900 } })
  try {
    await page.goto(`${origin}/p/${projectId}`)
    await page.waitForFunction(() => document.querySelector('canvas')?.width > 300)
    await button(page, '자동 정렬').click()
    const save = page.waitForResponse(
      (response) => isCommand(response.request(), 'move_pages') && response.ok()
    )
    await button(page, '7장 정렬').click()
    await save
    await page.getByRole('region', { name: '자동 정렬' }).waitFor({ state: 'hidden' })

    const after = await call('get_project', { projectId })
    assert.equal(after.revision, p.revision + 1)
    assert.deepEqual(after.order, order)
    assert.deepEqual(after.slideGroups, p.slideGroups)
    const [intro, first, , firstEnd, second, , ending] = after.pages
    assert.equal(first.y, intro.y)
    assert.equal(first.x, second.x)
    assert.ok(second.y > first.y)
    assert.ok(ending.x > firstEnd.x + 294)
    assert.ok(ending.y > first.y && ending.y < second.y)
  } finally {
    await page.close()
  }
})

test('ELK worker loads on demand, arranges just the chosen slides once, persists and still permits dragging', async () => {
  const { projectId, p } = await fixture()
  const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 807, height: 788 } })
  const workers = []
  const errors = []
  page.on('worker', (w) => workers.push(w.url()))
  page.on('pageerror', (e) => errors.push(e.message))
  try {
    await page.goto(`${origin}/p/${projectId}`)
    await page.waitForFunction(() => document.querySelector('canvas')?.width > 300)
    await openSelection(page)
    await page
      .locator('.tile')
      .nth(1)
      .click({ modifiers: ['Shift'] })
    await button(page, '배치').click()
    await button(page, '자동 정렬').click()
    assert.equal(workers.length, 0)
    await button(page, '세로').click()
    const save = page.waitForResponse((r) => isCommand(r.request(), 'move_pages'))
    await button(page, '2장 정렬').click()
    const layoutResponse = await save
    assert.ok(layoutResponse.ok(), await layoutResponse.text())
    await page.getByRole('region', { name: '자동 정렬' }).waitFor({ state: 'hidden' })
    assert.ok(workers.some((url) => url.includes('elk-worker')))
    await page.reload()
    await page.waitForFunction(() => document.querySelector('canvas')?.width > 300)
    const after = await call('get_project', { projectId })
    assert.equal(after.revision, p.revision + 1)
    assert.deepEqual(after.order, p.order)
    const [a, b] = after.pages.slice(1, 3)
    assert.equal(a.x, b.x)
    assert.ok(b.y > a.y)
    for (const i of [0, 3, 4]) assert.deepEqual(after.pages[i], p.pages[i])
    const canvas = await page.locator('canvas').boundingBox()
    const w = 3 * 372 + 294,
      h = Math.max(...after.pages.map((c) => c.y)) + (294 * 9) / 16 + 36
    const z = Math.min(1.2, (canvas.width - 72) / w, (canvas.height - 105) / h)
    const x = canvas.x + (canvas.width - w * z) / 2 + (b.x + 140) * z
    const y = canvas.y + (canvas.height - 36 - h * z) / 2 + (b.y + 36 + 80) * z
    const drag = page.waitForResponse((r) => isCommand(r.request(), 'move_page'))
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 26, y + 15, { steps: 5 })
    await page.mouse.up()
    const moveResponse = await drag
    assert.ok(moveResponse.ok(), await moveResponse.text())
    const final = await call('get_project', { projectId })
    assert.notEqual(final.pages[2].x, b.x)
    assert.deepEqual(final.order, p.order)
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
})

test('board menus arrange only peers and copy the exact slide ID from either surface', async () => {
  let { p, projectId, ids } = await fixture()
  p = await call('set_order', { projectId, expectedRevision: p.revision, order: ids })
  p = await call('save_sequence', {
    projectId,
    expectedRevision: p.revision,
    name: '작업 그룹',
    order: ids.slice(1, 4).reverse()
  })
  p = await call('move_pages', {
    projectId,
    expectedRevision: p.revision,
    positions: ids.map((pageId, i) => ({ pageId, x: i * 400, y: 0 }))
  })
  const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1400, height: 900 } })
  page.setDefaultTimeout(6000)
  try {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          async writeText(value) {
            window.copied = value
          }
        }
      })
    })
    await page.goto(`${origin}/p/${projectId}`)
    await page.waitForFunction(() => document.querySelector('canvas')?.width > 300)
    const item = (name) => page.getByRole('menuitem', { name, exact: true })
    const tile = (i) => page.locator('#slide-' + ids[i])
    const canvas = await page.locator('main canvas').boundingBox()
    const zoom = Math.min(1.2, (canvas.width - 72) / (1600 + 294))
    const card = (i, button = 'left') =>
      page.mouse.click(canvas.x + canvas.width / 2 + (i - 2) * 400 * zoom, canvas.y + canvas.height / 2, {
        button
      })
    const choose = async (...indices) => {
      await page.keyboard.down('Shift')
      for (const i of indices) await card(i)
      await page.keyboard.up('Shift')
    }
    const selection = item('선택한 슬라이드 정렬')
    await page.mouse.click(canvas.x + canvas.width / 2 - 200 * zoom, canvas.y + canvas.height / 2, {
      button: 'right'
    })
    assert.equal(await item('그룹 내 정렬').isEnabled(), true)
    await page.keyboard.press('Escape')
    await choose(0, 4)
    await card(4, 'right')
    await selection.waitFor()
    assert.equal(await selection.isEnabled(), true)
    await item('슬라이드 ID 복사').click()
    assert.equal(await page.evaluate(() => window.copied), ids[4])
    await choose(1)
    await card(1, 'right')
    assert.equal(await selection.isDisabled(), true)
    await page.keyboard.press('Escape')
    await button(page, '배치').click()
    assert.equal(await button(page, '자동 정렬').isDisabled(), true)
    assert.equal(await button(page, '위쪽 정렬').isDisabled(), true)
    await page.keyboard.press('Escape')
    await choose(0, 4, 2)
    await card(1, 'right')
    await selection.click()
    await button(page, '세로').click()
    const saved = () => page.waitForResponse((r) => isCommand(r.request(), 'move_pages') && r.ok())
    let response = saved()
    await button(page, '2장 정렬').click()
    await response
    const two = await call('get_project', { projectId })
    assert.equal(two.pages[1].x, two.pages[2].x)
    assert.ok(two.pages[2].y < two.pages[1].y)
    for (const i of [0, 3, 4]) assert.deepEqual(two.pages[i], p.pages[i])

    await page.locator('[data-group-labels] button').click({ button: 'right' })
    await item('그룹 내 정렬').click()
    response = saved()
    await button(page, '3장 정렬').click()
    await response
    const after = await call('get_project', { projectId })
    assert.deepEqual(after.slideGroups, p.slideGroups)
    assert.deepEqual(after.order, ids)
    assert.equal(after.revision, p.revision + 2)
    assert.equal(new Set(after.pages.slice(1, 4).map((card) => card.y)).size, 1)
    assert.ok(after.pages[3].x < after.pages[2].x && after.pages[2].x < after.pages[1].x)
    for (const i of [0, 4]) assert.deepEqual(after.pages[i], p.pages[i])

    await tile(2).click({ button: 'right' })
    await item('슬라이드 ID 복사').click()
    assert.equal(await page.evaluate(() => window.copied), ids[2])
    await page.locator('.other .tile').first().click({ button: 'right' })
    await item('슬라이드 ID 복사').waitFor()
    assert.equal(await page.getByRole('menuitem').count(), 1)
    await item('슬라이드 ID 복사').click()
    assert.equal(await page.evaluate(() => window.copied), ids[3])
  } finally {
    await page.close()
  }
})
