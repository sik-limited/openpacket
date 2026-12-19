import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openEditor, visitProject } from './editor-session.mjs'

test('a press on the board around a focused slide clears the element selection but keeps text editing', async (t) => {
  const { page, call, origin } = await openEditor(t)
  page.setDefaultTimeout(8000)
  let p = await call('create_project', { title: 'Focused selection' })
  p = await call('add_page', {
    projectId: p.id,
    expectedRevision: p.revision,
    title: 'Elements',
    html: '<h1>Heading</h1><p>Body text</p>'
  })
  const pageId = p.order.at(-1)
  await visitProject(page, origin, p.id)
  await page.locator('#slide-' + pageId).click()
  await page.locator('.focused .dock').waitFor()
  const slide = page.frameLocator('.focused iframe')
  const tools = page.locator('.focused .outlines .tools')
  const outline = page.locator('.focused .outlines .selection')
  const box = await page.locator('main canvas').boundingBox()
  const margin = () => page.mouse.click(box.x + 5, box.y + box.height / 2)

  await slide.getByText('Body text').click()
  await tools.waitFor()
  await margin()
  await tools.waitFor({ state: 'detached' })
  assert.equal(await outline.count(), 0)
  // The slide stays focused; only the selection is gone.
  assert.ok(await page.getByRole('button', { name: 'Back to board', exact: true }).isVisible())

  // A near miss while typing keeps the caret and the text toolbar.
  await slide.getByText('Heading').dblclick()
  const editing = slide.locator('h1[contenteditable]')
  await editing.waitFor()
  await margin()
  assert.equal(await editing.count(), 1)
  assert.ok(await tools.isVisible())
  await page.keyboard.press('End')
  await page.keyboard.type('!')
  assert.equal(await editing.innerText(), 'Heading!')
})

test('text in a flex paragraph stays editable by double-click despite line breaks and dividers', async (t) => {
  const { page, call, origin } = await openEditor(t)
  page.setDefaultTimeout(8000)
  let p = await call('create_project', { title: 'Flex text' })
  // A rule meant for one row also makes the headline a flex container, as on a real cover slide.
  p = await call('add_page', {
    projectId: p.id,
    expectedRevision: p.revision,
    title: 'Cover',
    css: 'main p{display:flex;align-items:center;gap:26px;font-size:32px} i{height:22px;width:1px;background:#999}',
    html:
      '<main><p class="who">Kim <i></i> Designer</p><p class="headline">First line,<br>second line</p>' +
      '<p class="row"><span>Alpha</span><span>Beta</span></p></main>'
  })
  await visitProject(page, origin, p.id)
  await page.locator('#slide-' + p.order.at(-1)).click()
  await page.locator('.focused .dock').waitFor()
  const slide = page.frameLocator('.focused iframe')
  const editable = (selector) => slide.locator(selector + '[contenteditable]')

  await slide.locator('p.headline').dblclick()
  await editable('p.headline').waitFor()
  await page.keyboard.press('End')
  await page.keyboard.type('!')
  assert.equal(await slide.locator('p.headline').innerText(), 'First line,\nsecond line!')
  await page.keyboard.press('Escape')
  await editable('p.headline').waitFor({ state: 'detached' })

  // The divider is a flex item, but the name and role around it are the paragraph's own text.
  await slide.locator('p.who').dblclick({ position: { x: 8, y: 16 } })
  await editable('p.who').waitFor()
  await page.keyboard.press('Escape')

  // Without text of its own, a flex row keeps each item separately editable.
  await slide.getByText('Alpha').dblclick()
  await editable('p.row span').waitFor()
  assert.equal(await editable('p.row').count(), 0)
})
