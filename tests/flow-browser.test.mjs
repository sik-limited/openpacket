import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { chromium } from 'playwright'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let cacheDir, server, browser
before(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), 'flow-vite-'))
  server = await createServer({
    configFile: false,
    cacheDir,
    plugins: [svelte({ configFile: false })],
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
    logLevel: 'error'
  })
  await server.listen()
  browser = await chromium.launch(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' })
})

after(async () => {
  await browser?.close()
  await server?.close()
  if (cacheDir) await rm(cacheDir, { recursive: true, force: true })
})

async function open(t) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })
  page.setDefaultTimeout(7000)
  await page.goto(server.resolvedUrls.local[0] + 'tests/fixtures/flow/')
  await page.waitForFunction(() => window.boards?.every((b) => b.store.nodesInitialized))
  return page
}

async function center(locator) {
  const box = await locator.boundingBox()
  assert.ok(box)
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

test('keyboard edits belong to the focused canvas and leave editable text alone', async (t) => {
  const page = await open(t)
  await page.evaluate(() => window.boards.forEach(({ store }) => store.selectNode('a')))
  await page.click('#outside')
  await page.keyboard.press('Backspace')
  const second = page.locator('[data-flow-root]').nth(1)
  await second.locator('.editor').focus()
  await page.keyboard.press('End')
  await page.keyboard.press('Backspace')
  assert.equal(await second.locator('.editor').innerText(), 'Edi')
  await second.focus()
  await page.keyboard.press('ArrowRight')
  assert.deepEqual(
    await page.evaluate(() => window.boards.map(({ store }) => store.getNode('a')?.position.x)),
    [60, 61]
  )
  await page.keyboard.press('Delete')
  assert.deepEqual(
    await page.evaluate(() => window.boards.map(({ store }) => store.nodes.map((n) => n.id))),
    [['a', 'b'], ['b']]
  )
  assert.deepEqual(await page.evaluate(() => window.boards[1].events.at(-1)), [
    'nodes',
    [{ type: 'remove', id: 'a' }]
  ])
})

test('only a completed, permitted connection on the correct canvas creates an edge', async (t) => {
  const page = await open(t)
  const second = page.locator('[data-flow-root]').nth(1)
  const from = await center(second.locator('[data-flow-node="a"] .source'))
  const to = await center(second.locator('[data-flow-node="b"] .target'))
  const drag = async () => {
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 4 })
    assert.equal(await page.evaluate(() => window.boards[1].store.connection.inProgress), true)
  }
  const counts = () => page.evaluate(() => window.boards.map(({ store }) => store.edges.length))
  await page.evaluate(() =>
    window.addEventListener('pointerdown', (e) => (window.dragPointer = e.pointerId), {
      capture: true,
      once: true
    })
  )
  await drag()
  await page.evaluate(
    ({ x, y }) =>
      window.dispatchEvent(
        new PointerEvent('pointercancel', { pointerId: window.dragPointer, clientX: x, clientY: y })
      ),
    to
  )
  assert.equal(await page.evaluate(() => window.boards[1].store.connection.inProgress), false)
  await page.mouse.up()
  assert.deepEqual(await counts(), [0, 0])
  await drag()
  await page.keyboard.press('Escape')
  await page.mouse.up()
  assert.deepEqual(await counts(), [0, 0])
  await page.evaluate(() => window.boards[1].store.updateNode('b', { connectable: false }))
  await drag()
  assert.equal(await page.evaluate(() => window.boards[1].store.connection.isValid), false)
  await page.mouse.up()
  assert.deepEqual(await counts(), [0, 0])
  await page.evaluate(() => window.boards[1].store.updateNode('b', { connectable: true }))
  await drag()
  await page.mouse.up()
  await drag()
  await page.mouse.up()
  assert.deepEqual(await counts(), [0, 1])
  assert.equal(await second.locator('.flow-edge-label').count(), 0)
  await page.evaluate(() => window.boards[1].store.deleteElements({ nodes: [{ id: 'a' }] }))
  assert.deepEqual(await counts(), [0, 0])
  assert.deepEqual(
    await page.evaluate(() =>
      window.boards[1].events
        .filter(([kind]) => kind === 'edges')
        .flatMap(([, changes]) => changes.map((c) => c.type))
    ),
    ['add', 'remove']
  )
})

test('drag callbacks finish, locked nodes stay put, and wheel zoom respects configured limits', async (t) => {
  const page = await open(t)
  const root = page.locator('[data-flow-root]').first()
  const pos = await center(root.locator('[data-flow-node="b"]'))
  await page.mouse.move(pos.x, pos.y)
  await page.mouse.down()
  await page.mouse.move(pos.x + 32, pos.y + 18, { steps: 3 })
  await page.mouse.up()
  assert.deepEqual(await page.evaluate(() => window.boards[0].store.getNode('b').position), { x: 352, y: 68 })
  const states = await page.evaluate(() =>
    window.boards[0].events.flatMap(([, changes]) =>
      changes.filter((c) => c.type === 'position').map((c) => c.dragging)
    )
  )
  assert.ok(states.includes(true))
  assert.equal(states.at(-1), false)
  await page.evaluate(() => window.boards[0].store.updateNode('b', { draggable: false, width: 90 }))
  await root.focus()
  await page.keyboard.press('ArrowLeft')
  assert.equal(await page.evaluate(() => window.boards[0].store.getNode('b').position.x), 352)
  assert.equal((await root.locator('[data-flow-node="b"]').boundingBox()).width, 90)
  for (const [deltaY, expected] of [
    [-4000, 1.5],
    [4000, 0.75]
  ]) {
    await root.dispatchEvent('wheel', { deltaY, clientX: 100, clientY: 110, bubbles: true, cancelable: true })
    assert.equal(await page.evaluate(() => window.boards[0].store.viewport.zoom), expected)
  }
})

test('removing a group alone keeps its child in place and reports a complete graph', async (t) => {
  const page = await open(t)
  const result = await page.evaluate(() => {
    const { store, events } = window.boards[0]
    store.setNodes([
      { id: 'parent', position: { x: 100, y: 20 }, width: 320, height: 160 },
      {
        id: 'child',
        parentId: 'parent',
        extent: 'parent',
        position: { x: 40, y: 50 },
        width: 100,
        height: 40
      }
    ])
    store.setEdges([{ id: 'edge', source: 'parent', target: 'child', deletable: false }])
    const before = store.getInternalNode('child').internals.positionAbsolute
    let count
    store.setOptions({
      onNodesChange: (changes) => {
        count = store.edges.length
        events.push(['nodes', changes])
      }
    })
    store.deleteElements({ nodes: [{ id: 'parent' }], cascade: false })
    return {
      before,
      node: store.getNode('child'),
      count,
      changes: events.flatMap(([, changes]) => changes.map((c) => c.type))
    }
  })
  assert.deepEqual(result.before, { x: 140, y: 70 })
  assert.deepEqual(result.node.position, result.before)
  assert.equal(result.node.parentId, undefined)
  assert.equal(result.node.extent, undefined)
  assert.equal(result.count, 0)
  assert.deepEqual(result.changes, ['remove', 'replace', 'remove'])
})

test('measurements stabilize after mounting and moving hundreds of nodes', async (t) => {
  const page = await open(t)
  const counts = await page.evaluate(async () => {
    const { store, calls } = window.boards[0]
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
    store.setNodes(
      Array.from({ length: 300 }, (_, i) => ({
        id: String(i),
        position: { x: (i % 20) * 160, y: Math.floor(i / 20) * 70 }
      }))
    )
    for (let i = 0; i < 5; i++) await frame()
    const mounted = calls.measureNode
    store.updateNode('0', { position: { x: 20, y: 30 } })
    for (let i = 0; i < 4; i++) await frame()
    return { mounted, after: calls.measureNode, options: calls.setOptions, ready: store.nodesInitialized }
  })
  assert.equal(counts.ready, true)
  assert.ok(counts.mounted >= 302 && counts.mounted <= 602, JSON.stringify(counts))
  assert.equal(counts.mounted, counts.after)
  assert.equal(counts.options, 1)
})
