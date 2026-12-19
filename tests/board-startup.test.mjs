import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openEditor, visitProject } from './editor-session.mjs'

test('board and rail share a bounded queue and remain interactive while thumbnails are pending', async (t) => {
  const { page, call, origin } = await openEditor(t)
  page.setDefaultTimeout(10000)
  let project = await call('create_project', { title: 'Board startup' })
  const projectId = project.id
  for (let i = 1; i < 6; i++)
    project = await call('add_page', {
      projectId,
      expectedRevision: project.revision,
      title: 'Slide ' + i,
      html: '<h1>Content ' + i + '</h1>'
    })
  const arrived = []
  let resume
  const gate = new Promise((resolve) => (resume = resolve))
  await page.route('**/api/thumb/**', async (route) => {
    arrived.push(route.request().url())
    await gate
    await route.continue()
  })
  const first = page.waitForRequest((r) => r.url().includes('/api/thumb/'))
  try {
    await visitProject(page, origin, projectId)
    await first
    assert.ok(arrived.length >= 1 && arrived.length <= 3)
    assert.equal(new Set(arrived).size, arrived.length)
    await page.locator('#slide-' + project.order[1]).click()
    await page.frameLocator('.focused iframe').getByText('Content 1').waitFor()
    await page.locator('.focused .dock').waitFor()
    assert.ok(arrived.length <= 3)
  } finally {
    resume()
  }
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.tile img')].every((el) => el.naturalWidth > 0)
  )
  await page.getByRole('button', { name: 'Back to board', exact: true }).click()
  await page.locator('.focused').waitFor({ state: 'detached' })
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  assert.equal(arrived.length, project.order.length)
  assert.equal(new Set(arrived).size, arrived.length)
})

test('a reused thumbnail host paints each new document and replaces changed styles', async (t) => {
  const { page, call, origin } = await openEditor(t)
  let project = await call('create_project', { title: 'Repaint' })
  const projectId = project.id
  await page.goto(origin)
  const color = async (html, css) => {
    project = await call('add_page', {
      projectId,
      expectedRevision: project.revision,
      title: 'Color',
      html,
      css
    })
    const { version } = project.pages.find((p) => p.id === project.order.at(-1))
    return page.evaluate(
      async (url) => {
        const response = await fetch(url)
        if (!response.ok) throw Error('Thumbnail failed ' + response.status)
        const image = await createImageBitmap(await response.blob())
        const ctx = document.createElement('canvas').getContext('2d')
        ctx.drawImage(image, 0, 0, 1, 1)
        image.close()
        return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => Math.round(v / 255))
      },
      '/api/thumb/' + version + '?projectId=' + projectId + '&revision=' + project.revision
    )
  }
  const css = 'body {background:red} main {background:lime;height:100vh}'
  assert.deepEqual(await color('<main></main>', css), [0, 1, 0])
  assert.deepEqual(await color('<section></section>', css), [1, 0, 0])
  assert.deepEqual(await color('<section></section>', 'body {background:blue}'), [0, 0, 1])
})

test('focused navigation keeps edits, ignores the margin and returns to the board explicitly', async (t) => {
  const { page, call, origin } = await openEditor(t)
  page.setDefaultTimeout(8000)
  let project = await call('create_project', { title: 'Focus navigation' })
  const projectId = project.id
  for (const title of ['Last', 'Middle'])
    project = await call('add_page', {
      projectId,
      expectedRevision: project.revision,
      title,
      html: '<h1>' + title + '</h1>'
    })
  const [first, last, middle] = project.order
  await call('set_order', { projectId, expectedRevision: project.revision, order: [first, middle, last] })
  await visitProject(page, origin, projectId)
  const button = (name) => page.getByRole('button', { name, exact: true })
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (value) => (window.copied = value) }
    })
  })
  const copyId = button('Copy slide ID'),
    previous = button('Previous slide'),
    next = button('Next slide'),
    overview = button('Back to board')
  const slide = page.frameLocator('.focused iframe')
  const board = page.locator('main canvas')
  await page.locator('#slide-' + first).click()
  await page.locator('.focused .dock').waitFor()
  assert.ok(await previous.isDisabled())
  const copyBox = await copyId.boundingBox()
  const slideBox = await page.locator('.focused iframe').boundingBox()
  assert.ok(copyBox.y + copyBox.height <= slideBox.y)
  assert.ok(Math.abs(copyBox.x + copyBox.width - slideBox.x - slideBox.width) < 1)
  await copyId.click()
  assert.equal(await page.evaluate(() => window.copied), first)
  await next.click()
  await slide.getByText('Middle').dblclick()
  const editing = slide.locator('h1[contenteditable]')
  await editing.fill('Pending draft')
  await copyId.click()
  assert.equal(await page.evaluate(() => window.copied), middle)
  const box = await board.boundingBox()
  const x = box.x + 5,
    y = box.y + box.height / 2
  await page.mouse.click(x, y)
  await page.mouse.dblclick(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 4, y + 18)
  await page.mouse.up()
  await page.mouse.wheel(0, 80)
  await page.keyboard.press('End')
  await page.keyboard.type('!')
  assert.equal(await editing.innerText(), 'Pending draft!')
  await next.click()
  await slide.getByText('Last').waitFor()
  assert.ok(await next.isDisabled())
  await previous.click()
  await slide.getByText('Pending draft!').waitFor()
  await page.keyboard.press('ArrowRight')
  await slide.getByText('Last').waitFor()
  await page.keyboard.press('ArrowLeft')
  await slide.getByText('Pending draft!').dblclick()
  await page.keyboard.press('Escape')
  assert.equal(await editing.count(), 0)
  assert.ok(await overview.isVisible())
  await page.keyboard.press('Escape')
  await page.locator('.focused').waitFor({ state: 'detached' })
  assert.equal(await page.locator('#slide-' + middle).getAttribute('aria-current'), 'true')

  await page.locator('#slide-' + middle).click()
  await page.locator('.focused .dock').waitFor()
  await page.setViewportSize({ width: 360, height: 640 })
  if (await page.locator('aside.left').isVisible()) await button('Contents').click()
  const dock = await page.locator('.focused .dock').boundingBox()
  const left = await previous.boundingBox(),
    right = await next.boundingBox()
  assert.ok(left.x + left.width <= dock.x && dock.x + dock.width <= right.x)
  await button('Layers').click()
  await page.keyboard.press('Escape')
  await page.locator('.canvas-panel').waitFor({ state: 'detached' })
  assert.ok(await overview.isVisible())
  await overview.click()
  await page.locator('.focused').waitFor({ state: 'detached' })
})
