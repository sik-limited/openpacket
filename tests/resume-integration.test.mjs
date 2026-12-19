import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decodePDFRawStream, PDFDocument, PDFRawStream } from 'pdf-lib'
import { jpegDimensions } from '../src/lib/domains/board/thumbnail-cache.ts'
import { command, download, isCommand, upload } from './commands.mjs'
import { openEditor } from './editor-session.mjs'

test('resume gallery, inline editing and scoped memory, source edits, Letter exports and backup share one project', async (t) => {
  const { page, call, origin } = await openEditor(t)
  await page.goto(origin)
  await page.getByRole('button', { name: 'New project', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Project type').selectOption('resume')
  await dialog.getByLabel('Project name').fill('Product design resume')
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await page.waitForURL('**/p/*')
  const projectId = new URL(page.url()).pathname.split('/').at(-1)
  let project = await call('get_project', { projectId })
  assert.equal(project.type, 'resume')
  assert.equal(project.pages.length, 1)
  const [pageId] = project.order
  const iframe = page.locator('iframe[title="Slide preview"]')
  await iframe.waitFor()
  assert.equal(await iframe.getAttribute('width'), '816')
  assert.equal(await iframe.getAttribute('height'), '1056')

  assert.equal(
    await page.getByRole('button', { name: 'Slide details', exact: true }).getAttribute('aria-expanded'),
    'false'
  )
  const document = page.frameLocator('iframe[title="Slide preview"]')
  await document.locator('#name').dblclick()
  const name = document.locator('#name[contenteditable]')
  await name.waitFor()
  assert.equal(await name.textContent(), '')
  assert.equal(await name.getAttribute('aria-placeholder'), 'Your Name')
  assert.deepEqual(
    (await call('search_memory', { projectId, query: 'expertise', semantic: false, scope: 'editor' })).hits,
    []
  )
  assert.equal(await iframe.getAttribute('sandbox'), 'allow-same-origin')
  const before = project.revision
  const saved = page.waitForResponse(
    (response) => isCommand(response.request(), 'patch_page') && response.ok()
  )
  await name.fill('Evergreen')
  await saved
  await page.waitForFunction(
    () => document.querySelector('iframe')?.contentDocument?.activeElement?.id === 'name'
  )
  const savedAgain = page.waitForResponse(
    (response) => isCommand(response.request(), 'patch_page') && response.ok()
  )
  await name.fill('Avery Morgan')
  await savedAgain
  const context = await call('get_editor_context', { projectId, sinceRevision: before })
  assert.equal(context.type, 'resume')
  const initial = await call('get_project', { projectId, atRevision: before })
  assert.equal(initial.revision, before)
  assert.notEqual(initial.pages[0].version, (await call('get_project', { projectId })).pages[0].version)
  assert.deepEqual(context.changes.changedPageIds, [pageId])
  assert.doesNotMatch(JSON.stringify(context), /Avery|Evergreen|"pages":\[|"order":/)
  const query = { projectId, query: 'Avery', semantic: false }
  assert.deepEqual((await call('search_memory', query)).hits, [])
  assert.deepEqual(
    (await call('search_memory', { ...query, scope: 'editor' })).hits.map((hit) => hit.id),
    [pageId]
  )
  assert.deepEqual((await call('search_memory', { ...query, scope: 'editor', query: 'Evergreen' })).hits, [])
  await page.getByRole('button', { name: 'Slide details', exact: true }).click()
  assert.equal(await page.getByRole('textbox').count(), 2)
  assert.equal(await page.getByRole('textbox', { name: 'Full name' }).count(), 0)
  await page.getByRole('button', { name: 'Slide details', exact: true }).click()
  project = await call('get_project', { projectId })
  project = await call('patch_page', {
    projectId,
    pageId,
    expectedRevision: project.revision,
    operations: [{ op: 'append', part: 'css', text: '\n.resume h1 { color: #345678; }' }]
  })
  const source = await call('get_page', { projectId, pageId })
  assert.equal('currentRevision' in source, false)
  const oldSource = await call('get_page', { projectId, pageId, atRevision: before })
  assert.equal(oldSource.currentRevision, project.revision)
  assert.doesNotMatch(oldSource.html, /Avery Morgan/)
  assert.match(source.html, /Avery Morgan/)
  assert.doesNotMatch(source.html, /contenteditable|data-resume-field/)
  await page.waitForFunction(() => {
    const doc = document.querySelector('iframe')?.contentDocument
    const name = doc?.getElementById('name')
    return (
      name?.textContent === 'Avery Morgan' &&
      doc.defaultView.getComputedStyle(name).color === 'rgb(52, 86, 120)'
    )
  })
  assert.match(source.css, /color: #345678/)
  project = await call('set_page_visibility', {
    projectId,
    pageId,
    expectedRevision: project.revision,
    visibility: 'public'
  })

  const scope = { projectId, revision: project.revision }
  const thumb = await call('get_thumbnail', { ...scope, version: source.version })
  assert.deepEqual(jpegDimensions(await download(origin, thumb.fileId)), { width: 306, height: 396 })
  const png = await call('export_portfolio', { ...scope, format: 'png' })
  const image = await download(origin, png.fileId)
  assert.deepEqual([image.readUInt32BE(16), image.readUInt32BE(20)], [1224, 1584])
  const pdfOutput = await call('export_portfolio', { ...scope, format: 'pdf' })
  const pdf = await PDFDocument.load(await download(origin, pdfOutput.fileId))
  assert.equal(pdf.getPageCount(), 1)
  assert.deepEqual(pdf.getPage(0).getSize(), { width: 612, height: 792 })
  const streams = pdf.context.enumerateIndirectObjects().flatMap(([, object]) => {
    if (!(object instanceof PDFRawStream)) return []
    try {
      return [Buffer.from(decodePDFRawStream(object).decode()).toString()]
    } catch {
      return []
    }
  })
  assert.ok(
    streams.some((stream) => /\bBT\b.*\b(?:Tj|TJ)\b/s.test(stream)),
    'Letter PDF contains text'
  )
  assert.ok(
    streams.some((stream) => stream.includes('begincmap')),
    'Letter PDF maps characters to Unicode'
  )

  await page.goto(origin)
  await page.getByRole('button', { name: 'Resumes 1', exact: true }).click()
  assert.equal(await page.getByRole('link', { name: /Product design resume/ }).count(), 1)
  assert.equal(await page.getByRole('link', { name: /Landscape example/ }).count(), 0)
  const backup = await call('create_backup', { projectId })
  const fileId = await upload(origin, await download(origin, backup.fileId))
  const restored = await call('restore_backup', { fileId })
  assert.equal((await call('get_project', { projectId: restored.projectId })).type, 'resume')
})

test('artboard presets, local overrides, live resizing, and export pixel counts use the same page sizes', async (t) => {
  const { page, call, origin } = await openEditor(t)
  page.setDefaultTimeout(8000)
  await page.goto(origin)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog')
  const select = (name, value) => dialog.getByRole('combobox', { name, exact: true }).selectOption(value)
  const preview = (width, height) =>
    page.locator(`iframe[title="Slide preview"][width="${width}"][height="${height}"]`).waitFor()
  const apply = async () => {
    await button('Apply size').click()
    await dialog.waitFor({ state: 'hidden' })
  }
  const openSize = async () => {
    await button('Project settings').click()
    await dialog.getByRole('button', { name: 'Artboard size', exact: true }).click()
  }
  await button('New project').click()
  await select('Artboard size', 'full-hd')
  await dialog.getByLabel('Project name').fill('Mixed formats')
  await button('Create').click()
  await page.waitForURL('**/p/*')
  const projectId = new URL(page.url()).pathname.split('/').at(-1)
  const read = () => call('get_project', { projectId })
  assert.equal(await button('Mixed formats').count(), 0)
  await button('Project settings').focus()
  await page.keyboard.press('Enter')
  await dialog.getByRole('button', { name: 'General', exact: true }).waitFor()
  const dimensions = await dialog.boundingBox()
  await dialog.getByLabel('Project name').fill('Mixed artboards')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByRole('heading', { name: 'Mixed artboards', exact: true }).waitFor()
  assert.equal(await dialog.getByRole('button', { name: /^(Presentation|Authoring skill)$/ }).count(), 0)
  await dialog.getByRole('button', { name: 'Artboard size', exact: true }).click()
  await select('Size preset', 'custom')
  assert.deepEqual(await dialog.boundingBox(), dimensions)
  await dialog.getByRole('button', { name: 'General', exact: true }).click()
  assert.deepEqual(await dialog.boundingBox(), dimensions)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Project settings')
  await page.getByRole('button', { name: /^All slides/ }).click()
  await button('Manage groups').click()
  await dialog.waitFor()
  assert.equal(await dialog.getByText('Group text and shared values', { exact: true }).count(), 0)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  const initial = await call('set_common_value', {
    projectId,
    expectedRevision: (await read()).revision,
    key: 'contact',
    value: 'contact@example.test'
  })
  assert.equal(initial.commonValues.contact.value, 'contact@example.test')
  await page.locator('#slide-' + initial.order[0]).click()
  await preview(1920, 1080)
  const p = await call('add_page', { projectId, expectedRevision: initial.revision, title: 'Print' })
  const pageId = p.order[1]
  await page.locator('#slide-' + pageId).click()
  await openSize()
  assert.equal(await dialog.getByLabel('Apply to').inputValue(), 'all')
  await select('Apply to', 'current')
  await select('Size preset', 'a4')
  await button('Swap width and height').click()
  await apply()
  await preview(1123, 794)
  const landscape = await read()
  assert.deepEqual(landscape.pages[1].pageSize, { width: 297, height: 210, unit: 'mm' })
  assert.equal(landscape.pages[0].pageSize, undefined)
  assert.deepEqual(
    landscape.pages.map((c) => c.version),
    p.pages.map((c) => c.version)
  )
  await openSize()
  await select('Apply to', 'current')
  await dialog.getByRole('checkbox', { name: /Use project size/ }).check()
  await apply()
  await preview(1920, 1080)
  const reset = await read()
  assert.equal(reset.pages[1].pageSize, undefined)
  await call('set_page_size', {
    projectId,
    expectedRevision: reset.revision,
    pageIds: [pageId],
    pageSize: 'a4'
  })
  await preview(794, 1123)
  await button('Export').click()
  await dialog.getByRole('group', { name: 'Format' }).getByRole('button', { name: 'PNG', exact: true }).click()
  // The slide clicked last is what gets exported: the A4 page alone. Print quality brings its
  // long edge to 300 dpi on a full A4 sheet, which takes 4×.
  assert.match(await dialog.locator('p.target').textContent(), /1 slide/)
  const quality = dialog.getByRole('group', { name: 'Image quality' })
  const summary = dialog.locator('p.summary')
  assert.equal(await quality.getByRole('button', { name: 'Print' }).getAttribute('aria-pressed'), 'true')
  assert.match(await summary.textContent(), /3176 × 4492 px, 300 dpi on A4/)
  await quality.getByRole('button', { name: 'Web' }).click()
  assert.match(await summary.textContent(), /1191 × 1685 px, for screens/)
  await page.keyboard.press('Escape')
  await openSize()
  await select('Size preset', 'custom')
  await dialog.getByLabel('Width', { exact: true }).fill('1600')
  await dialog.getByLabel('Height', { exact: true }).fill('900')
  await apply()
  await preview(1600, 900)
  const all = await read()
  assert.deepEqual(all.pageSize, { width: 1600, height: 900, unit: 'px' })
  assert.ok(all.pages.every((c) => !c.pageSize))
  await command(origin, 'set_page_size', { projectId, expectedRevision: reset.revision, pageSize: 'a3' }, 409)
  assert.equal((await read()).revision, all.revision)
  const added = await call('add_page', { projectId, expectedRevision: all.revision, title: 'Unselected' })
  const third = added.order[2]
  await page.locator('#slide-' + third).waitFor()
  for (const id of all.order) await page.locator('#slide-' + id).click({ modifiers: ['Shift'] })
  await openSize()
  await select('Apply to', 'selection')
  await select('Size preset', '4:3')
  await apply()
  const subset = await read()
  assert.deepEqual(
    subset.pages.map((c) => c.pageSize?.width),
    [1024, 1024, undefined]
  )
  assert.deepEqual((await call('get_page', { projectId, pageId: third })).pageSize, all.pageSize)
})
