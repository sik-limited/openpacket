import { test } from 'node:test'
import assert from 'node:assert/strict'
import { command, isCommand } from './commands.mjs'
import { openEditor, visitProject } from './editor-session.mjs'

// A new project starts with one slide; five more give a row of six.
async function fixture(call, title) {
  let p = await call('create_project', { title })
  const projectId = p.id
  for (let i = 1; i < 6; i++)
    p = await call('add_page', {
      projectId,
      expectedRevision: p.revision,
      title: 'Slide ' + i,
      html: '<h1>Slide ' + i + '</h1>'
    })
  return { p, projectId, ids: p.order.slice() }
}

const pageIds = (p) => p.pages.map((c) => c.id)

test('delete_page removes several slides and the groups they empty in one revision, and one undo restores them', async (t) => {
  const { call, origin } = await openEditor(t)
  let { p, projectId, ids } = await fixture(call, 'Bulk delete')
  assert.equal(ids.length, 6)
  const write = async (name, args) =>
    (p = await call(name, { projectId, expectedRevision: p.revision, ...args }))
  await write('save_sequence', { name: 'Branch', order: [ids[2], ids[3], ids[4]], apply: true })
  const branch = p.slideGroups[0].id
  await write('save_sequence', { name: 'Other', order: [ids[0], ids[5]], nextGroupIds: [branch] })
  const other = p.slideGroups[0].id
  await write('create_board_group', { name: 'Stack', pageIds: [ids[1], ids[2], ids[5]] })
  await write('set_page_dependencies', { pageId: ids[3], requires: [ids[2]], companions: [] })
  await write('set_compositions', { compositions: [{ name: 'Apply', groupIds: [branch] }] })
  const edit = (args, status) =>
    command(origin, 'delete_page', { projectId, expectedRevision: p.revision, ...args }, status)

  // Exactly one of pageId and pageIds, without duplicates.
  const refused = async (args, message) => assert.match((await edit(args, 400)).message, message)
  const unchanged = p.revision
  await refused({}, /missing or duplicated/)
  await refused({ pageId: ids[1], pageIds: [ids[2]] }, /missing or duplicated/)
  await edit({ pageIds: [] }, 400)
  await refused({ pageIds: [ids[1], ids[1]] }, /more than once/)
  // The default group always keeps a slide.
  await refused({ pageIds: ids }, /at least one slide in the “Default” group/)
  // Slide 3 requires slide 2: slide 2 cannot leave alone, only together with slide 3.
  await refused({ pageId: ids[2] }, /prerequisite slide is missing/)
  // A submission built only from Branch would have nothing left to submit.
  await refused({ pageIds: [ids[2], ids[3], ids[4]] }, /at least one slide in the “Apply” group/)
  assert.equal((await call('get_project', { projectId })).revision, unchanged)

  await write('set_compositions', {
    compositions: [{ id: p.compositions[0].id, name: 'Apply', groupIds: [branch, other] }]
  })
  const before = p
  // Every Branch slide leaves, so the active Branch group leaves with them.
  p = await edit({ pageIds: [ids[2], ids[1], ids[3], ids[4]] })
  assert.equal(p.revision, before.revision + 1)
  assert.deepEqual(pageIds(p), [ids[0], ids[5]])
  assert.equal(p.activeGroupId, undefined)
  assert.equal(p.baseOrder, undefined)
  assert.deepEqual(p.order, [ids[0], ids[5]])
  assert.deepEqual(
    p.slideGroups.map(({ id, order, nextGroupIds }) => ({ id, order, nextGroupIds })),
    [{ id: other, order: [ids[0], ids[5]], nextGroupIds: undefined }]
  )
  assert.deepEqual(p.compositions[0].groupIds, [other])
  assert.deepEqual(p.stacks ?? [], [])
  assert.equal(p.dependencies?.[ids[3]], undefined)
  const [latest] = await call('history', { projectId })
  assert.equal(latest.revision, p.revision)
  assert.match(latest.label, /4/)

  // One undo brings every slide back with its groups, links, stack and dependency.
  p = await call('undo', { projectId, expectedRevision: p.revision })
  assert.equal(p.revision, before.revision + 2)
  for (const key of [
    'order',
    'activeGroupId',
    'baseOrder',
    'slideGroups',
    'compositions',
    'stacks',
    'dependencies'
  ])
    assert.deepEqual(p[key], before[key], key)
  assert.deepEqual(pageIds(p), pageIds(before))

  // A single slide that is the last one in its group takes the group with it as well.
  await write('save_sequence', { name: 'Solo', order: [ids[5]] })
  p = await edit({ pageId: ids[5] })
  assert.deepEqual(pageIds(p), ids.slice(0, 5))
  assert.deepEqual(
    p.slideGroups.map((g) => [g.name, g.order]),
    [
      ['Other', [ids[0]]],
      ['Branch', [ids[2], ids[3], ids[4]]]
    ]
  )
})

test('a dragged selection is deleted from the context menu at once and comes back with one undo', async (t) => {
  const { page, call, origin } = await openEditor(t)
  page.setDefaultTimeout(8000)
  let { p, projectId, ids } = await fixture(call, 'Board bulk delete')
  // Slides 2 and 3 are the whole Branch group, so deleting them asks first and removes it too.
  p = await call('save_sequence', {
    projectId,
    expectedRevision: p.revision,
    name: 'Branch',
    order: [ids[2], ids[3]]
  })
  p = await call('move_pages', {
    projectId,
    expectedRevision: p.revision,
    positions: ids.map((pageId, i) => ({ pageId, x: i * 400, y: 0 }))
  })
  const before = p
  await visitProject(page, origin, projectId)
  const item = (name) => page.getByRole('menuitem', { name, exact: true })
  const canvas = await page.locator('main canvas').boundingBox()
  const width = (ids.length - 1) * 400 + 294
  const zoom = Math.min(1.2, (canvas.width - 72) / width)
  const screenX = (x) => canvas.x + canvas.width / 2 + (x - width / 2) * zoom
  const middle = canvas.y + canvas.height / 2
  const card = (i, button = 'left') => page.mouse.click(screenX(i * 400 + 147), middle, { button })

  // Drag from the empty board between slides 0 and 1 to between slides 3 and 4.
  await page.mouse.move(screenX(347), canvas.y + canvas.height * 0.25)
  await page.mouse.down()
  await page.mouse.move(screenX(1547), canvas.y + canvas.height * 0.75, { steps: 8 })
  await page.mouse.up()
  await page.getByText('3 selected', { exact: true }).waitFor()

  // Outside the selection, the menu still acts on one slide only.
  await card(0, 'right')
  await item('Delete slide').waitFor()
  assert.equal(await item('Delete 3 slides').count(), 0)
  await page.keyboard.press('Escape')
  await page.getByText('3 selected', { exact: true }).waitFor()

  await card(2, 'right')
  await item('Delete 3 slides').click()
  const dialog = page.getByRole('dialog', { name: 'Delete 3 slides' })
  await dialog.getByText('Slides used in several groups (2)', { exact: false }).waitFor()
  await dialog.getByText('Groups left with no slides will also be deleted: Branch').waitFor()
  const deleted = page.waitForResponse((r) => isCommand(r.request(), 'delete_page'))
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  const response = await deleted
  assert.ok(response.ok(), await response.text())
  assert.deepEqual(new Set(response.request().postDataJSON().args.pageIds), new Set(ids.slice(1, 4)))
  await page.getByRole('status').getByText('Slides deleted (3).').waitFor()

  p = await call('get_project', { projectId })
  assert.equal(p.revision, before.revision + 1)
  assert.deepEqual(pageIds(p), [ids[0], ids[4], ids[5]])
  assert.deepEqual(p.slideGroups, [])
  for (const id of ids.slice(1, 4)) await page.locator('#slide-' + id).waitFor({ state: 'detached' })
  assert.equal(await page.getByText(/\d+ selected/).count(), 0)

  const undone = page.waitForResponse((r) => isCommand(r.request(), 'undo'))
  await page.keyboard.press('ControlOrMeta+z')
  assert.ok((await undone).ok())
  p = await call('get_project', { projectId })
  assert.equal(p.revision, before.revision + 2)
  assert.deepEqual(pageIds(p), pageIds(before))
  assert.deepEqual(p.order, before.order)
  assert.deepEqual(p.slideGroups, before.slideGroups)
  for (const id of ids) await page.locator('#slide-' + id).waitFor()
})
