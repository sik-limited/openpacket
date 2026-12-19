// Run after npm run build. Timings are medians, never CI thresholds.
import assert from 'node:assert/strict'
import { presentationContext } from '../src/lib/domains/sequences/template.ts'
import { applyPageDocumentOperations, createPageSource } from '../src/lib/karma/page-document.ts'

function report(name, samples) {
  console.log(name, samples.sort((a, b) => a - b)[Math.floor(samples.length / 2)].toFixed(3), 'ms')
}
function measure(name, run) {
  const samples = []
  for (let i = 0; i < 11; i++) {
    const start = performance.now()
    run()
    if (i >= 2) samples.push(performance.now() - start)
  }
  report(name, samples)
}
const pages = Array.from({ length: 2000 }, (_, i) => ({
  id: 'slide-' + i,
  title: 'Slide ' + i,
  cover: i === 0
}))
measure('Numbering and contents (2000 slides)', () => {
  assert.equal(presentationContext(pages, 'slide-1900').pageNumber, '1900')
})
const source = createPageSource({
  html:
    '<main>' +
    Array.from({ length: 200 }, (_, i) => '<p style="position:absolute">Item ' + i + '</p>').join('') +
    '</main>'
})
const changes = Array.from({ length: 60 }, (_, i) => ({
  op: 'set_style',
  selector: 'body > main:nth-of-type(1) > p:nth-of-type(' + (i + 1) + ')',
  style: { translate: '10px 20px !important' }
}))
measure('Apply 60 style changes (200 siblings)', () => {
  assert.equal(applyPageDocumentOperations(source, changes).document.html.split('translate:').length, 61)
})
if (process.argv.includes('--browser')) {
  const { openEditor, visitProject } = await import('../tests/editor-session.mjs')
  let cleanup
  try {
    const { page, call, origin } = await openEditor({
      after(fn) {
        cleanup = fn
      }
    })
    page.setDefaultTimeout(6000)
    let project = await call('create_project', { title: 'Canvas bench' })
    const projectId = project.id
    const { css } = await call('get_page', { projectId, pageId: project.order[0] })
    const ids = []
    for (let i = 0; i < 8; i++) {
      project = await call('add_page', {
        projectId,
        expectedRevision: project.revision,
        title: 'Slide ' + i,
        html: '<h1 id="title' + i + '">Slide ' + i + '</h1>',
        css
      })
      ids.push(project.order.at(-1))
    }
    const loads = [],
      opens = []
    let assets = 0
    page.on('request', (r) => {
      if (r.url().includes('/assets/') && r.url().includes('projectId=')) assets++
    })
    for (let i = 0; i < 5; i++) {
      const start = performance.now()
      await visitProject(page, origin, projectId)
      loads.push(performance.now() - start)
    }
    assets = 0
    for (const [i, id] of ids.entries()) {
      const start = performance.now()
      await page.locator('#slide-' + id).evaluate((el) => el.click())
      await page.waitForFunction(
        (id) =>
          document.querySelector('.focused iframe')?.contentDocument?.getElementById(id) &&
          !!document.querySelector('.focused .dock'),
        'title' + i
      )
      opens.push(performance.now() - start)
    }
    report('Board navigation to canvas (9 slides)', loads)
    report('Slide click to editable iframe', opens)
    console.log('Asset requests across 8 slides', assets)
  } finally {
    await cleanup?.()
  }
}
