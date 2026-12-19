import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isCommand } from './commands.mjs'
import { openEditor, visitProject } from './editor-session.mjs'

test('double-clicking a board slide opens the Karma canvas directly and saves rich text', async (t) => {
  const { page, call, origin } = await openEditor(t)
  page.setDefaultTimeout(10000)
  const initial = await call('create_project', { title: 'Manual edit' })
  const projectId = initial.id
  const [pageId] = initial.order
  const css = 'section { padding: 90px } h1 { font: 700 52px Arial } p { font: 32px Arial }'
  await call('patch_page', {
    projectId,
    pageId,
    expectedRevision: initial.revision,
    operations: [
      {
        op: 'set',
        part: 'html',
        text: `<section>
        <h1 id="heading">Original heading</h1>
        <p>Keep <strong>formatted</strong> text</p>
        <p id="slot">Page <span data-template="total-pages">fallback</span></p>
        <svg viewBox="0 0 40 40" width="40" height="40"><rect width="40" height="40"/></svg>
      </section>`
      },
      { op: 'set', part: 'css', text: css }
    ]
  })
  await visitProject(page, origin, projectId)
  const board = page.locator('main canvas').first()
  await board.click()
  assert.equal(await page.locator('.focused').count(), 0)
  await board.dblclick()
  const iframe = page.locator('.focused iframe')
  const preview = page.frameLocator('.focused iframe')
  const heading = preview.locator('#heading')
  await heading.click()
  assert.equal(await page.getByRole('button', { name: /^(Edit slide|Done editing)$/ }).count(), 0)
  assert.equal(await iframe.getAttribute('sandbox'), 'allow-same-origin')
  assert.equal(await heading.getAttribute('contenteditable'), null)
  const button = (name) => page.getByRole('button', { name, exact: true })
  await button('Edit text').waitFor()
  const saved = () =>
    page.waitForResponse((response) => isCommand(response.request(), 'patch_page') && response.ok())
  const first = saved()
  await page.keyboard.press('Enter')
  await preview.locator('#heading[contenteditable]').fill('Edited heading')
  await first
  await page.waitForFunction(
    () => document.querySelector('.focused iframe').contentDocument.activeElement.id === 'heading'
  )
  await page.keyboard.press('Escape')
  assert.equal(await heading.getAttribute('contenteditable'), null)
  await preview.locator('strong').dblclick()
  const paragraph = preview.locator('p[contenteditable]')
  await paragraph.evaluate((el) => {
    const selection = el.ownerDocument.getSelection()
    const range = el.ownerDocument.createRange()
    range.selectNodeContents(el.lastChild)
    selection.removeAllRanges()
    selection.addRange(range)
  })
  const second = saved()
  await button('Italic').click()
  await paragraph.locator('i').waitFor()
  await button('Finish text editing').click()
  await second
  await preview.locator('#slot').dblclick()
  assert.equal(await preview.locator('[contenteditable]').count(), 0)
  await preview.locator('rect').click()
  await page.locator('.focused [role=group][aria-label=svg]').waitFor()
  await button('Duplicate element').click()
  assert.equal(await preview.locator('svg').count(), 2)
  await button('Delete').click()
  assert.equal(await preview.locator('svg').count(), 1)
  const third = saved()
  await page.keyboard.press('Control+s')
  await third
  const source = await call('get_page', { projectId, pageId })
  assert.equal(source.css, css)
  assert.match(source.html, /<strong>formatted<\/strong><i> text<\/i>/)
  assert.match(source.html, /data-template="total-pages">fallback/)
  assert.doesNotMatch(source.html, /contenteditable|spellcheck|data-openpacket|<button/)
  await visitProject(page, origin, projectId)
  await page.locator('#slide-' + pageId).click()
  await preview.getByText('Edited heading', { exact: true }).waitFor()
  await preview.locator('p i').waitFor()
  await page.setViewportSize({ width: 360, height: 640 })
  const contents = button('Contents')
  if ((await contents.getAttribute('aria-expanded')) === 'true') await contents.click()
  await heading.click()
  const tools = await page.locator('.focused .tools').boundingBox()
  assert.ok(tools.x >= 0 && tools.x + tools.width <= 360)
  await button('Style').click()
  const panel = await page.locator('.canvas-panel').boundingBox()
  const slide = await iframe.boundingBox()
  assert.ok(panel.y >= slide.y + slide.height && panel.y + panel.height <= 640)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await iframe.waitFor({ state: 'detached' })
})

test('dragging inside Flex and Grid changes source placement and keeps later text edits attached', async (t) => {
  const { page, call, origin } = await openEditor(t)
  page.setDefaultTimeout(10000)
  const project = await call('create_project', { title: 'Flow edit' })
  const projectId = project.id
  const [pageId] = project.order
  await call('patch_page', {
    projectId,
    pageId,
    expectedRevision: project.revision,
    operations: [
      {
        op: 'set',
        part: 'html',
        text: `<main>
          <div id="row"><p>One</p><p>Two</p><p>Three</p></div>
          <div id="column"><p>Four</p><p>Five</p></div>
          <div id="grid"><p>A</p><p>B</p><p>C</p><p>D</p></div>
          <div id="fixed"><p id="left-cell">Left</p><p id="right-cell">Right</p></div>
        </main>`
      },
      {
        op: 'set',
        part: 'css',
        text: `main { margin: 70px; width: 780px }
          p { width: 115px; min-height: 46px; margin: 0; background: #eee; padding: 12px }
          #row, #column, #grid, #fixed { gap: 18px; margin-bottom: 32px }
          #row, #column { display: flex }
          #column { flex-direction: column; width: 140px }
          #grid, #fixed { display: grid; grid-template-columns: repeat(2, 115px); width: max-content }
          #left-cell { grid-area: 1 / 1 }
          #right-cell { grid-area: 1 / 2 }`
      }
    ]
  })
  const frame = page.frameLocator('.focused iframe')
  const open = async () => {
    await visitProject(page, origin, projectId)
    await page.locator('#slide-' + pageId).click()
    await page.locator('.focused .page:not([inert])').waitFor()
  }
  await open()

  const cdp = await page.context().newCDPSession(page)
  const dispatch = (type, point, button = {}) =>
    cdp.send('Input.dispatchMouseEvent', { type, ...point, ...button })
  const pointOf = async (locator, xFraction = 0.5, yFraction = 0.5) => {
    const box = await locator.boundingBox()
    assert.ok(box)
    return { x: box.x + box.width * xFraction, y: box.y + box.height * yFraction }
  }
  const drag = async (item, ref, xFraction, yFraction, cancel = false) => {
    const start = await pointOf(item)
    const end = await pointOf(ref, xFraction, yFraction)
    await dispatch('mouseMoved', start)
    await dispatch('mousePressed', start, { button: 'left', buttons: 1, clickCount: 1 })
    await dispatch('mouseMoved', end, { button: 'left', buttons: 1 })
    await page.locator('.focused .drop').waitFor()
    if (cancel) await page.keyboard.press('Escape')
    await dispatch('mouseReleased', end, { button: 'left', clickCount: 1 })
  }
  const children = (selector) => frame.locator(selector + ' > p').allTextContents()
  const text = (value) => frame.getByText(value, { exact: true })
  await drag(text('One'), text('Three'), 0.8, 0.5, true)
  assert.deepEqual(await children('#row'), ['One', 'Two', 'Three'])
  await drag(text('One'), text('Three'), 0.8, 0.5)
  assert.deepEqual(await children('#row'), ['Two', 'Three', 'One'])
  // Apply an edit to an id-less element after its original nth-of-type selector changed.
  await text('One').dblclick()
  await frame.locator('#row [contenteditable]').fill('One edited')
  await page.keyboard.press('Escape')
  await drag(text('Three'), text('Five'), 0.5, 0.8)
  assert.deepEqual(await children('#row'), ['Two', 'One edited'])
  assert.deepEqual(await children('#column'), ['Four', 'Five', 'Three'])

  await drag(text('D'), text('A'), 0.2, 0.5)
  assert.deepEqual(await children('#grid'), ['D', 'A', 'B', 'C'])
  const fixedColumns = () =>
    frame
      .locator('#fixed p')
      .evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).gridColumnStart))
  await drag(text('Left'), text('Right'), 0.8, 0.5)
  assert.deepEqual(await children('#fixed'), ['Right', 'Left'])
  assert.deepEqual(await fixedColumns(), ['1', '2'])
  assert.equal(
    await frame
      .locator('#row p, #column p, #grid p, #fixed p')
      .evaluateAll((nodes) => nodes.every((node) => getComputedStyle(node).translate === 'none')),
    true
  )
  await cdp.detach()

  const save = page.waitForResponse(
    (response) => isCommand(response.request(), 'save_project') && response.ok()
  )
  await page.keyboard.press('Control+s')
  await save
  await open()
  assert.deepEqual(await children('#row'), ['Two', 'One edited'])
  assert.deepEqual(await children('#column'), ['Four', 'Five', 'Three'])
  assert.deepEqual(await children('#grid'), ['D', 'A', 'B', 'C'])
  assert.deepEqual(await children('#fixed'), ['Right', 'Left'])
  assert.deepEqual(await fixedColumns(), ['1', '2'])
  const source = await call('get_page', { projectId, pageId })
  assert.doesNotMatch(source.html, /translate:|contenteditable|data-openpacket/)
})

test(
  'reopening a slide replays pending changes without replacing text typed during a save',
  { timeout: 20000 },
  async (t) => {
    const { page, call, origin } = await openEditor(t)
    page.setDefaultTimeout(10000)
    const project = await call('create_project', { title: 'Queued edits' })
    const projectId = project.id
    const [pageId] = project.order
    await call('patch_page', {
      projectId,
      pageId,
      expectedRevision: project.revision,
      operations: [
        { op: 'set', part: 'html', text: '<div><div><p>Nested</p></div><p>Outer</p></div>' },
        { op: 'set', part: 'css', text: 'p { margin: 60px; font: 40px Arial }' }
      ]
    })
    await visitProject(page, origin, projectId)
    const open = () => page.locator('#slide-' + pageId).click()
    await open()
    const frame = page.frameLocator('.focused iframe')
    const editor = frame.locator('p[contenteditable]')
    const started = Promise.withResolvers()
    const release = Promise.withResolvers()
    const patches = []
    await page.route('**/api/execute', async (route) => {
      if (isCommand(route.request(), 'patch_page')) {
        patches.push(route.request().postDataJSON().args.operations)
        if (patches.length === 1) {
          started.resolve()
          await release.promise
        }
      }
      await route.continue()
    })
    await frame.getByText('Outer').dblclick()
    await editor.fill('First')
    await editor.fill('In flight')
    await started.promise
    try {
      await editor.fill('다시 입력')
      for (let i = 0; i < 4; i++) await page.keyboard.press('Escape')
      await page.locator('.focused').waitFor({ state: 'detached' })
      await open()
      await frame.getByText('다시 입력').dblclick()
      await editor.fill('최종 문구')
    } finally {
      release.resolve()
    }
    const saved = page.waitForResponse((r) => isCommand(r.request(), 'save_project') && r.ok())
    await page.keyboard.press('Control+s')
    await saved
    assert.deepEqual(
      patches.map((ops) => ops.map((op) => op.html)),
      [['In flight'], ['최종 문구']]
    )
    assert.equal(await editor.innerText(), '최종 문구')
    const source = await call('get_page', { projectId, pageId })
    assert.equal(source.html, '<div><div><p>Nested</p></div><p>최종 문구</p></div>')
  }
)

test('layers select covered content and style adjustments survive project undo and redo', async (t) => {
  const { page, call, origin } = await openEditor(t)
  page.setDefaultTimeout(10000)
  const project = await call('create_project', { title: 'Inspector' })
  const projectId = project.id
  const [pageId] = project.order
  await call('patch_page', {
    projectId,
    pageId,
    expectedRevision: project.revision,
    operations: [
      {
        op: 'set',
        part: 'html',
        text: '<main><p id="under">Covered title</p><div id="over">Cover</div><span data-template="total-pages">0</span></main>'
      },
      {
        op: 'set',
        part: 'css',
        text: 'p,div{margin:0;position:absolute;left:100px;top:140px;width:280px;height:100px;font-size:32px}div{background:gray}'
      }
    ]
  })
  await visitProject(page, origin, projectId)
  await page.locator('#slide-' + pageId).click()
  const button = (name) => page.getByRole('button', { name, exact: true })
  const frame = page.frameLocator('.focused iframe')
  const title = frame.locator('#under')
  await button('Layers').click()
  assert.equal(await page.locator('.layer:disabled').count(), 1)
  await page.getByRole('searchbox', { name: 'Search layers' }).fill('covered')
  await page.locator('.layer').click()
  await page.locator('.tools[aria-label="p#under"]').waitFor()
  await button('Style').click()
  const size = page.getByRole('spinbutton', { name: 'Font size' })
  assert.equal(await size.inputValue(), '32')
  await size.fill('45')
  await size.press('Tab')
  await button('Align center').click()
  await page.getByRole('slider', { name: 'Opacity' }).press('ArrowLeft')
  const info = () =>
    title.evaluate((el) => {
      const style = getComputedStyle(el)
      return [style.fontSize, style.textAlign, style.opacity]
    })
  assert.deepEqual(await info(), ['45px', 'center', '0.99'])
  await button('Reset Opacity').click()
  assert.deepEqual(await info(), ['45px', 'center', '1'])
  await button('Switch panel side').click()
  const save = page.waitForResponse((r) => isCommand(r.request(), 'save_project') && r.ok())
  await page.keyboard.press('Control+s')
  await save
  const source = await call('get_page', { projectId, pageId })
  assert.match(source.html, /font-size: 45px/)
  assert.match(source.html, /text-align: center/)
  assert.doesNotMatch(source.html, /opacity|contenteditable|data-openpacket/)
  assert.match(source.html, /data-template="total-pages">0/)
  await button('Undo project edit').click()
  await page.waitForFunction(
    () =>
      document.querySelector('.focused iframe')?.contentDocument?.getElementById('under')?.style.fontSize ===
      ''
  )
  await button('Redo project edit').click()
  await page.waitForFunction(
    () =>
      document.querySelector('.focused iframe')?.contentDocument?.getElementById('under')?.style.fontSize ===
      '45px'
  )
  await button('Back to board').click()
  await page.locator('.focused').waitFor({ state: 'detached' })
})

test('positioned elements snap, cancel, nudge and retain their CSS transforms after reload', async (t) => {
  const { page, call, origin } = await openEditor(t)
  page.setDefaultTimeout(10000)
  const project = await call('create_project', { title: 'Placement' })
  const projectId = project.id
  const [pageId] = project.order
  await call('patch_page', {
    projectId,
    pageId,
    expectedRevision: project.revision,
    operations: [
      { op: 'set', part: 'html', text: '<section><p id="label">Position</p></section>' },
      {
        op: 'set',
        part: 'css',
        text: 'section { transform:scale(.8);transform-origin:0 0 } p { margin:0;position:absolute;top:200px;left:300px;translate:-50% 0;transform:rotate(5deg);font-size:42px;width:200px;height:90px }'
      }
    ]
  })
  const open = async () => {
    await visitProject(page, origin, projectId)
    await page.locator('#slide-' + pageId).click()
    await page.locator('.focused .dock').waitFor()
  }
  await open()
  const iframe = page.locator('.focused iframe')
  const box = await iframe.boundingBox()
  const label = page.frameLocator('.focused iframe').locator('#label')
  const center = () =>
    label.evaluate((el) => {
      const rect = el.getBoundingClientRect()
      return [rect.left + rect.width / 2, rect.top + rect.height / 2].map(Math.round)
    })
  const start = await center()
  const drag = async (cancel) => {
    const r = await label.boundingBox()
    await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + 2, box.y + box.height / 2 - 2, { steps: 6 })
    await page.locator('.guide.vertical').waitFor()
    await page.locator('.guide.horizontal').waitFor()
    if (cancel) await page.keyboard.press('Escape')
    await page.mouse.up()
  }
  await drag(true)
  assert.deepEqual(await center(), start)
  await drag(false)
  assert.deepEqual(await center(), [640, 360])
  await page.keyboard.press('Shift+ArrowRight')
  await page.keyboard.press('ArrowUp')
  assert.deepEqual(await center(), [650, 359])
  const saved = page.waitForResponse((r) => isCommand(r.request(), 'save_project') && r.ok())
  await page.keyboard.press('Control+s')
  await saved
  await open()
  assert.deepEqual(await center(), [650, 359])
  const source = await call('get_page', { projectId, pageId })
  assert.match(source.css, /rotate\(5deg\)/)
  assert.match(source.html, /translate: calc\(-50%/)
  await label.click()
  await page.getByRole('button', { name: 'Style', exact: true }).click()
  await page.getByRole('button', { name: 'Reset position' }).click()
  assert.deepEqual(await center(), start)
})

test('marquee selects unlocked elements, moves, aligns, distributes and resizes them together', async (t) => {
  const { page, call, origin } = await openEditor(t)
  page.setDefaultTimeout(5000)
  const project = await call('create_project', { title: 'Selection' })
  const projectId = project.id,
    pageId = project.order[0]
  await call('patch_page', {
    projectId,
    pageId,
    expectedRevision: project.revision,
    operations: [
      {
        op: 'set',
        part: 'html',
        text: '<main><p id="one">One</p><div><p id="two">Two</p></div><p id="three">Three</p><span data-template="total-pages">slot</span><aside>Other</aside></main>'
      },
      {
        op: 'set',
        part: 'css',
        text: `
      main {width:100%; height:100%; position:absolute; inset:0}
      p,aside,span {position:absolute; margin:0; width:120px; height:60px; background:#eee; font:26px Arial}
      #one {left:160px;top:200px;transform-origin:0 0}
      div {position:absolute;inset:0;transform:scale(.8);transform-origin:0 0;pointer-events:none}
      #two {left:440px;top:300px;pointer-events:auto}
      #three {left:680px;top:300px;translate:-10% 0}
      aside {left:970px;top:250px} span {left:200px;top:330px}
    `
      }
    ]
  })
  const open = async () => {
    await visitProject(page, origin, projectId)
    await page.locator('#slide-' + pageId).click()
    await page.locator('.focused .dock').waitFor()
  }
  await open()
  const frame = page.frameLocator('.focused iframe')
  const one = frame.locator('#one')
  const box = await page.locator('.focused iframe').boundingBox()
  const scale = box.width / 1280
  const pt = (x, y) => ({ x: box.x + x * scale, y: box.y + y * scale })
  const drag = async (a, b, cancel = false) => {
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 5 })
    if (cancel) await page.keyboard.press('Escape')
    await page.mouse.up()
  }
  const geometry = () =>
    frame.locator('p').evaluateAll((els) =>
      els.map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect()
        return { x, y, width, height }
      })
    )
  const close = (a, b, tolerance = 2) =>
    assert.ok(Math.abs(a - b) < tolerance, `${a} should be close to ${b}`)
  const initial = await geometry()
  await drag(pt(100, 160), pt(840, 410))
  const count = (n) => page.locator('.focused .tools[aria-label="' + n + ' selected"]').waitFor()
  await count(3)
  await frame.locator('#three').click({ modifiers: ['Shift'] })
  await count(2)
  await frame.locator('#three').click({ modifiers: ['Shift'] })
  await count(3)
  await drag(pt(200, 223), pt(245, 267), true)
  assert.deepEqual(await geometry(), initial)
  await drag(pt(200, 223), pt(245, 267))
  await page.keyboard.press('Shift+ArrowRight')
  const moved = await geometry()
  for (const [i, r] of moved.entries()) {
    close(r.x - initial[i].x, 55)
    close(r.y - initial[i].y, 44)
  }
  const button = (name) => page.getByRole('button', { name, exact: true })
  await button('Align top').click()
  await button('Space horizontally').click()
  const [a, b, c] = await geometry()
  close(a.y, b.y)
  close(a.y, c.y)
  close(b.x - a.x - a.width, c.x - b.x - b.width)
  const se = page.locator('.focused .resize.se')
  const resize = async (cancel) => {
    const r = await se.boundingBox()
    const start = { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    await drag(
      start,
      { x: start.x + (c.x + c.width - a.x) * scale * 0.25, y: start.y + a.height * scale * 0.25 },
      cancel
    )
  }
  await resize(true)
  assert.deepEqual(await geometry(), [a, b, c])
  await resize(false)
  const resized = await geometry()
  for (const [i, r] of resized.entries()) {
    const old = [a, b, c][i]
    close(r.width, old.width * 1.25)
    close(r.height, old.height * 1.25)
    close(r.x, a.x + (old.x - a.x) * 1.25)
    close(r.y, a.y)
  }
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.focused .resize').count(), 0)
  await one.click()
  await frame.locator('#two').click({ modifiers: ['Control'] })
  await count(2)
  const saved = page.waitForResponse((r) => isCommand(r.request(), 'save_project') && r.ok())
  await page.keyboard.press('Control+s')
  await saved
  const source = await call('get_page', { projectId, pageId })
  assert.equal(source.html.match(/scale:/g).length, 3)
  assert.match(source.html, /<span data-template="total-pages">slot<\/span><aside>Other<\/aside>/)
  assert.doesNotMatch(source.html, /transition|marquee|resize/)
  await open()
  assert.deepEqual(await geometry(), resized)
})

test('flex items share preview media and group edits round-trip through undo and redo', async (t) => {
  const { page, call, origin } = await openEditor(t)
  page.setDefaultTimeout(10000)
  const project = await call('create_project', { title: 'Flex selection' })
  const projectId = project.id
  const [pageId] = project.order
  const { css } = await call('get_page', { projectId, pageId })
  const hash = css.match(/asset:\/\/([\da-f]{64})/)[1]
  const other = await call('add_page', {
    projectId,
    expectedRevision: project.revision,
    title: 'More',
    html: '<main><span>A</span><span>B</span><span>C</span></main>',
    css:
      css +
      'main {display:flex;gap:40px;margin:120px;width:max-content} span {width:110px;height:80px;background:#eee;font-size:30px}'
  })
  let requests = 0
  page.on('request', (request) => {
    if (request.url().includes('/assets/' + hash)) requests++
  })
  await visitProject(page, origin, projectId)
  await page.locator('#slide-' + pageId).click()
  await page.locator('.focused .dock').waitFor()
  const iframe = page.locator('.focused iframe')
  assert.ok(await iframe.evaluate((el) => el.srcdoc.includes('blob:http') && !el.srcdoc.includes('base64,')))
  const next = other.order.at(-1)
  await page.locator('#slide-' + next).click()
  const frame = page.frameLocator('.focused iframe')
  const spans = frame.locator('span')
  await spans.first().waitFor()
  await page.locator('.focused .dock').waitFor()
  assert.equal(requests, 1)
  const row = await frame.locator('main').boundingBox()
  await page.mouse.move(row.x - 15, row.y - 15)
  await page.mouse.down()
  await page.mouse.move(row.x + row.width + 15, row.y + row.height + 15, { steps: 5 })
  await page.mouse.up()
  await page.locator('.focused .tools[aria-label="3 selected"]').waitFor()
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Shift+ArrowDown')
  const translations = () => spans.evaluateAll((els) => els.map((el) => el.style.translate))
  assert.deepEqual(await translations(), Array(3).fill('0px 20px'))
  const button = (name) => page.getByRole('button', { name, exact: true })
  await button('Undo project edit').click()
  const waitForValues = (value) =>
    page.waitForFunction((v) => {
      const els = document.querySelector('.focused iframe')?.contentDocument?.querySelectorAll('main > span')
      return els?.length === 3 && [...els].every((el) => el.style.translate === v)
    }, value)
  await waitForValues('')
  await button('Redo project edit').click()
  await waitForValues('0px 20px')
  const saved = await call('get_page', { projectId, pageId: next })
  assert.ok(saved.css.includes('asset://' + hash))
  assert.doesNotMatch(saved.html + saved.css, /blob:http|base64,/)
})
