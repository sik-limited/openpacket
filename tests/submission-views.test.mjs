import assert from 'node:assert/strict'
import { test } from 'node:test'
import { submissionEdges } from '../src/lib/domains/board/model/group-edges.ts'
import { submissionPath } from '../src/lib/domains/board/model/submission-path.ts'
import {
  compositionProject,
  submissionRoutes,
  toggleCompositionPages
} from '../src/lib/domains/sequences/submission-routes.ts'
import { openEditor, visitProject } from './editor-session.mjs'
import { command, download, upload, isCommand } from './commands.mjs'

async function dragLastToStart(page, tiles) {
  // The rail animates newly opened folders and closes gaps after a page is removed.
  await tiles.last().hover()
  await tiles.first().evaluate(async (tile) => {
    const rail = tile.closest('.rail')
    await Promise.allSettled(rail.getAnimations({ subtree: true }).map((a) => a.finished))
  })
  const from = await tiles.last().boundingBox()
  const to = await tiles.first().boundingBox()
  await page.mouse.move(from.x + 40, from.y + 20)
  await page.mouse.down()
  try {
    await page.mouse.move(to.x + 40, to.y + 8, { steps: 16 })
    await page.mouse.move(to.x + 40, to.y + 7)
    await tiles.first().locator('..').locator('.slot.target').waitFor({ state: 'attached' })
  } finally {
    await page.mouse.up()
  }
}

test('only selected pages and branches participate in a submission', () => {
  const project = {
    order: ['other', 'cover', 'b', 'a'],
    slideGroups: [
      { id: 'intro', name: 'Intro', order: ['cover', 'skip'], nextGroupIds: ['case', 'out'] },
      { id: 'case', name: 'Case', order: ['cover', 'a', 'skip2', 'b'], overrides: { a: ['copy'] } },
      { id: 'out', name: 'Other', order: ['other'] }
    ]
  }
  assert.deepEqual(submissionRoutes(project), [])
  project.compositions = [
    { id: 'one', name: 'Brand', groupIds: ['intro', 'case'], pageIds: ['cover', 'a', 'b'] },
    { id: 'two', name: 'Product', groupIds: ['intro', 'out'] }
  ]
  const [one, two] = submissionRoutes(project)
  assert.deepEqual(one.order, ['cover', 'a', 'b'])
  assert.deepEqual(two.order, ['cover', 'skip', 'other'])
  const restored = toggleCompositionPages(project, project.compositions[0], ['skip2'])
  assert.deepEqual(restored.pageIds, ['cover', 'a', 'skip2', 'b'])
  const edges = submissionEdges(one.sections)
  assert.deepEqual(
    edges.map(({ from, to }) => [from, to]),
    [
      ['cover', 'a'],
      ['a', 'b']
    ]
  )
  assert.deepEqual(compositionProject(project, 'one').defaultOverrides, { a: ['copy'] })
  assert.deepEqual(compositionProject(project).order, ['other', 'cover', 'b', 'a'])
  project.slideGroups[1].order.push('more')
  assert.deepEqual(compositionProject(project, 'one').order, ['cover', 'a', 'b'])
})

test('the rail controls group transitions even across branches, revisits and folded slides', () => {
  const project = {
    order: [],
    slideGroups: [
      { id: 'intro', order: ['cover'], nextGroupIds: ['first', 'second'] },
      { id: 'first', order: ['a', 'b', 'skip'] },
      { id: 'second', order: ['c', 'd'] }
    ],
    compositions: [{
      id: 'route',
      groupIds: ['intro', 'first', 'second'],
      pageIds: ['cover', 'a', 'c', 'd', 'b', 'extra']
    }]
  }
  const [route] = submissionRoutes(project)
  assert.deepEqual(route.sections.map((s) => s.id), ['intro', 'first', 'second', 'first', undefined])
  assert.deepEqual(route.sections.flatMap((s) => s.order), route.order)
  assert.deepEqual(submissionEdges(route.sections, new Map([['d', 'c']])), [
    { from: 'cover', to: 'a', exit: 'intro', enter: 'first' },
    { from: 'a', to: 'c', exit: 'first', enter: 'second' },
    { from: 'c', to: 'b', exit: 'second', enter: 'first' },
    { from: 'b', to: 'extra', exit: 'first', enter: undefined }
  ])
})

test('group arrows leave the right edge and clear intermediate rows at overview zoom', () => {
  const box = (y, width, x = 0) => ({ x, y, width, height: 24 })
  const loop = box(0, 260), pico = box(30, 290), sorcerer = box(50, 400)
  const noiz = box(110, 310), end = box(96, 60, 350)
  const boxes = [loop, pico, sorcerer, noiz, end]
  const entry = submissionPath(loop, sorcerer, boxes)
  assert.equal(entry[0][0], loop.width)
  assert.ok(entry[1][0] > pico.width)
  assert.equal(entry.at(-1)[1], sorcerer.y)
  const back = submissionPath(sorcerer, pico, boxes)
  assert.equal(back[0][0], sorcerer.width)
  assert.ok(back.every(([x]) => x >= pico.width))
  const around = submissionPath(pico, noiz, boxes)
  assert.ok(around[1][0] > sorcerer.width)
  assert.ok(around[2][1] > sorcerer.y + sorcerer.height && around[2][1] < end.y)
  assert.equal(around.at(-1)[1], noiz.y)
  const forward = submissionPath(noiz, end, boxes)
  assert.equal(forward[0][0], noiz.width)
  assert.equal(forward.at(-1)[0], end.x)
})

test('the submission rail filters the same board, preserves the preview and saves exclusions per role', async (t) => {
  const { page, call, origin } = await openEditor(t)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(7500)
  let p = await call('create_project', { title: 'Cover' })
  const projectId = p.id
  const read = () => call('get_project', { projectId })
  const write = async (name, args) =>
    (p = await call(name, { projectId, expectedRevision: p.revision, ...args }))
  for (const title of ['One', 'Two', 'Three', 'End']) await write('add_page', { title })
  const original = p.order
  await write('save_sequence', { name: 'Case', order: original.slice(1, 4) })
  const caseId = p.slideGroups[0].id
  await write('save_sequence', { name: 'Intro', order: original.slice(0, 1), nextGroupIds: [caseId] })
  const introId = p.slideGroups[0].id
  await write('set_compositions', {
    compositions: [
      { name: 'Brand', groupIds: [introId, caseId], job: 'Designer' },
      { name: 'Product', groupIds: [caseId] }
    ]
  })
  const brand = p.compositions[0].id
  const initial = await read()
  await page.setViewportSize({ width: 784, height: 788 })
  await page.addInitScript(() => {
    const stroke = CanvasRenderingContext2D.prototype.strokeRect
    const clear = CanvasRenderingContext2D.prototype.clearRect
    window.cards = []
    CanvasRenderingContext2D.prototype.clearRect = function (...args) {
      if (this.canvas.closest('main') && args[2] >= this.canvas.clientWidth) window.cards = []
      return clear.apply(this, args)
    }
    CanvasRenderingContext2D.prototype.strokeRect = function (...args) {
      if (this.canvas.closest('main') && args[2] === 294) {
        const matrix = this.getTransform()
        const pos = matrix.transformPoint(new DOMPoint(147, 83))
        const bounds = this.canvas.getBoundingClientRect()
        window.cards.push({
          x: bounds.x + pos.x / devicePixelRatio,
          y: bounds.y + pos.y / devicePixelRatio,
          alpha: this.globalAlpha
        })
      }
      return stroke.apply(this, args)
    }
  })
  await visitProject(page, origin, projectId)
  const slides = page.getByRole('tab', { name: 'Slides', exact: true })
  const submissions = page.getByRole('tab', { name: 'Submissions', exact: true })
  const panel = page.locator('#panel-submissions')
  const canvas = await page.locator('main canvas').elementHandle()
  const zoom = () => page.locator('main .zoom .percent').innerText()
  const before = await zoom()
  const flow = page.getByRole('button', { name: 'Flowchart', exact: true })
  assert.equal(await flow.count(), 0)
  assert.equal(await page.locator('.panelHead .group').count(), 0)
  await slides.press('ArrowRight')
  await panel.waitFor()
  assert.equal(await canvas.isVisible(), true)
  assert.equal(await zoom(), before)
  assert.equal(await panel.locator('.route').count(), 2)
  assert.doesNotMatch(await panel.innerText(), /Intro|Case/)
  const rowTops = () =>
    panel.locator('.route').evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().top))
  const initialTops = await rowTops()
  const label = page.locator('[data-group-labels] button[title="Intro"]')
  const group = page.locator('[data-group-labels] button[title="Case"]')
  assert.equal(await label.locator('.rank').innerText(), '1')
  assert.equal(await group.locator('.rank').innerText(), '2')
  await flow.click()
  assert.equal(await flow.getAttribute('aria-pressed'), 'false')
  assert.equal(await page.locator('[data-group-labels] .rank').count(), 0)
  await flow.click()
  await panel.getByRole('button', { name: /Product/ }).click()
  assert.deepEqual(await rowTops(), initialTops)
  assert.doesNotMatch(await panel.innerText(), /Intro|Case/)
  assert.equal(await group.locator('.rank').innerText(), '1')
  assert.equal(await label.evaluate((el) => getComputedStyle(el).opacity), '0.32')
  await panel.getByRole('button', { name: /Brand/ }).click()
  assert.equal(await label.evaluate((el) => getComputedStyle(el).opacity), '1')
  assert.deepEqual(await read(), initial)
  const saved = (action) => page.waitForResponse((r) => isCommand(r.request(), action) && r.ok())
  const edit = panel.getByRole('button', { name: 'Edit selection' })
  const done = page.getByRole('button', { name: 'Done', exact: true })
  const tiles = panel.locator('.tile')
  const ids = () => tiles.evaluateAll((els) => els.map((el) => el.id.slice('submission-slide-'.length)))
  await edit.click()
  await done.waitFor()
  assert.equal(await page.getByRole('dialog').count(), 0)
  assert.equal(await panel.locator('input[type=checkbox], .grouped').count(), 0)
  assert.deepEqual(await ids(), original.slice(0, 4))
  await group.click()
  assert.deepEqual(await ids(), [original[0]])
  await group.click()
  assert.deepEqual(await ids(), original.slice(0, 4))
  await page.waitForFunction(() => window.cards.length >= 5)
  const coordinates = await page.evaluate(() => window.cards.slice(-5).sort((a, b) => a.y - b.y || a.x - b.x))
  const middle = coordinates[2]
  await page.mouse.click(middle.x, middle.y)
  assert.deepEqual(await ids(), [original[0], original[1], original[3]])
  await page.waitForFunction(
    ({ x, y }) => window.cards.some((c) => Math.abs(c.x - x) < 1 && Math.abs(c.y - y) < 1 && c.alpha < 0.3),
    middle
  )
  await dragLastToStart(page, tiles)
  const finalOrder = [original[3], original[0], original[1]]
  assert.deepEqual(await ids(), finalOrder)
  assert.equal(await group.locator('.rank').innerText(), '1·3')
  assert.equal(await label.locator('.rank').innerText(), '2')
  await panel.getByLabel('Submission name').fill('Brand design')
  assert.deepEqual(await read(), initial)
  const edited = saved('set_compositions')
  await done.click()
  await edited
  await panel.getByRole('button', { name: /Brand design/, pressed: true }).waitFor()
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  await page.getByRole('dialog').waitFor()
  assert.match(await page.locator('dialog p.target').textContent(), /Brand design.*3 slides/)
  await page.keyboard.press('Escape')
  await visitProject(page, origin, projectId)
  await submissions.click()
  await edit.click()
  await done.waitFor()
  assert.deepEqual(await ids(), finalOrder)
  await group.click()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await panel.getByRole('button', { name: /Product/ }).click()
  await edit.click()
  await done.waitFor()
  assert.deepEqual(await ids(), original.slice(1, 4))
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await panel.getByRole('button', { name: 'New submission' }).click()
  await panel.getByLabel('Submission name').fill('New role')
  await group.click()
  const created = saved('set_compositions')
  await done.click()
  await created
  await panel.getByRole('button', { name: /New role/, pressed: true }).waitFor()
  await slides.click()
  await page.locator('#slide-' + original[1]).click()
  await page.locator('main .focused').waitFor()
  await submissions.click()
  await page.locator('main .focused').waitFor()
  p = await read()
  assert.deepEqual(p.order, original)
  assert.deepEqual(p.slideGroups, initial.slideGroups)
  assert.deepEqual(p.pages, initial.pages)
  assert.deepEqual(p.compositions[0].pageIds, finalOrder)
  assert.equal(p.compositions[0].id, brand)
  assert.equal(p.compositions.length, 3)
  assert.deepEqual(errors, [])
  await command(
    origin,
    'set_compositions',
    {
      projectId,
      expectedRevision: p.revision,
      compositions: [{ name: 'Invalid', groupIds: [], pageIds: ['unknown'] }]
    },
    400
  )
  for (const pageId of [original[0], original[1], original[3]])
    await write('set_page_visibility', { pageId, visibility: 'public' })
  const file = await call('export_portfolio', {
    projectId,
    revision: p.revision,
    compositionId: brand,
    format: 'pdf'
  })
  assert.equal(file.report.verification.pageCount, 3)
  const single = await call('export_portfolio', {
    projectId, revision: p.revision, compositionId: brand, format: 'pdf', pageIds: [finalOrder[0]]
  })
  const one = await call('save_submission', {
    projectId, fileId: single.fileId, company: 'Team', role: 'Brand', posting: ''
  })
  const selected = await call('get_submission', { id: one.id })
  assert.deepEqual(selected.snapshot.order, [finalOrder[0]])
  assert.equal(selected.posting, 'Designer')
  await command(origin, 'export_portfolio', {
    projectId, revision: p.revision, compositionId: brand, format: 'pdf',
    pageIds: [original.find((id) => !finalOrder.includes(id))]
  }, 400)
  const frozen = await call('save_submission', {
    projectId,
    fileId: file.fileId,
    company: 'Team',
    role: 'Brand',
    posting: ''
  })
  const submission = await call('get_submission', { id: frozen.id })
  assert.deepEqual(submission.snapshot.order, finalOrder)
  assert.equal(submission.posting, 'Designer')
  const backup = await call('create_backup', { projectId })
  const copy = await call('restore_backup', {
    fileId: await upload(origin, await download(origin, backup.fileId))
  })
  const restored = await call('get_project', { projectId: copy.projectId })
  assert.deepEqual(submissionRoutes(restored)[0].order, [
    restored.order[3],
    restored.order[0],
    restored.order[1]
  ])
  assert.deepEqual(restored.slideGroups[0].nextGroupIds, [restored.slideGroups[1].id])
})

test('submission folders share slide previews, sort independently, and support copy and delete', async (t) => {
  const { page, call, origin } = await openEditor(t)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(7500)
  let p = await call('create_project', { title: 'Portfolio' })
  const projectId = p.id
  const read = () => call('get_project', { projectId })
  const write = async (name, args) =>
    (p = await call(name, { projectId, expectedRevision: p.revision, ...args }))
  for (const title of ['One', 'Two', 'Three', 'Four']) await write('add_page', { title })
  const [a, b, c, d, e] = p.order
  await write('save_sequence', { name: 'Case', order: [b, c, d, e] })
  const groupIds = [p.slideGroups[0].id]
  await write('set_compositions', {
    compositions: [
      { name: 'Brand', job: 'First job', groupIds, pageIds: [a, d, b] },
      { name: 'Product', job: 'Second job', groupIds }
    ]
  })
  const initial = await read()
  const panel = page.locator('#panel-submissions')
  const folder = (name) => panel.getByRole('button', { name: new RegExp('^' + name + ' ') })
  const tiles = panel.locator('.tile')
  const ids = () => tiles.evaluateAll((els) => els.map((el) => el.id.slice('submission-slide-'.length)))
  const open = async () => {
    await visitProject(page, origin, projectId)
    await page.getByRole('tab', { name: 'Submissions', exact: true }).click()
  }
  const saved = () => page.waitForResponse((r) => isCommand(r.request(), 'set_compositions') && r.ok())
  await page.setViewportSize({ width: 784, height: 788 })
  await open()
  assert.equal(await tiles.count(), 0)
  await folder('Brand').click()
  assert.equal(await folder('Brand').getAttribute('aria-expanded'), 'true')
  assert.deepEqual(await ids(), [a, d, b])
  assert.equal(await panel.locator('.group-name, .insert, .append, .library').count(), 0)
  await tiles.nth(1).click()
  await page.locator('main .focused').waitFor()
  assert.equal(await tiles.nth(1).getAttribute('aria-current'), 'true')
  await folder('Brand').click()
  assert.equal(await folder('Brand').getAttribute('aria-expanded'), 'false')
  assert.equal(await tiles.count(), 0)
  await folder('Product').click()
  assert.deepEqual(await ids(), [b, c, d, e])
  // Selecting a folder takes precedence over the slide still focused in the previous folder.
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  const target = page.getByRole('dialog').locator('p.target')
  await target.waitFor()
  assert.match(await target.textContent(), /Product.*4 slides/)
  await page.keyboard.press('Escape')
  await folder('Brand').click()
  assert.equal(await folder('Product').getAttribute('aria-expanded'), 'false')
  assert.deepEqual(await read(), initial)
  await folder('Brand').click({ button: 'right' })
  const duplicate = saved()
  await page.getByRole('menuitem', { name: 'Duplicate' }).click()
  await duplicate
  await folder('Copy of Brand').waitFor()
  assert.deepEqual(await ids(), [a, d, b])
  const copy = (await read()).compositions[1]
  assert.notEqual(copy.id, initial.compositions[0].id)
  assert.equal(copy.job, 'First job')
  assert.deepEqual(copy.groupIds, groupIds)
  const sorted = saved()
  await dragLastToStart(page, tiles)
  await sorted
  assert.deepEqual(await ids(), [b, a, d])
  await open()
  await folder('Copy of Brand').click()
  assert.deepEqual(await ids(), [b, a, d])
  const moved = saved()
  await tiles.first().press('Alt+ArrowDown')
  await moved
  assert.deepEqual(await ids(), [a, b, d])
  assert.deepEqual((await read()).compositions[0], initial.compositions[0])
  await folder('Copy of Brand').press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  assert.equal((await read()).compositions.length, 3)
  await folder('Copy of Brand').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  const removed = saved()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await removed
  await folder('Copy of Brand').waitFor({ state: 'detached' })
  const result = await read()
  assert.deepEqual(result.compositions, initial.compositions)
  assert.deepEqual(result.order, initial.order)
  assert.deepEqual(result.slideGroups, initial.slideGroups)
  assert.deepEqual(result.pages, initial.pages)
  await page.setViewportSize({ width: 390, height: 820 })
  await folder('Brand').click()
  assert.deepEqual(await ids(), [a, d, b])
  assert.equal(await tiles.first().isVisible(), true)
  assert.deepEqual(errors, [])
})
