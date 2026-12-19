// Run after npm run build. Pass build directories to compare with the same fixture:
// RUNS=3 node scripts/bench-board.mjs test-results/baseline/build build
// Each cold run uses fresh project storage, a new server and an empty browser cache.
import { openEditor } from '../tests/editor-session.mjs'
import assert from 'node:assert/strict'

async function run(build) {
  let cleanup
  try {
    const { page, origin, call } = await openEditor(
      {
        after(fn) {
          cleanup = fn
        }
      },
      build
    )
    let project = await call('create_project', { title: 'Board loading' })
    const projectId = project.id
    const { css } = await call('get_page', { projectId, pageId: project.order[0] })
    for (let i = 1; i < 9; i++)
      project = await call('add_page', {
        projectId,
        expectedRevision: project.revision,
        title: 'Slide ' + i,
        html: '<h1>Slide ' + i + '</h1><p>테스트 페이지</p>',
        css
      })
    const url = origin + '/p/' + projectId
    await page.addInitScript(() => {
      if (self !== top) return
      const record = (window.boardSample = { tasks: [], count: 0 })
      new PerformanceObserver((list) =>
        record.tasks.push(...list.getEntries().map((e) => Math.round(e.duration)))
      ).observe({ type: 'longtask', buffered: true })
      const draw = CanvasRenderingContext2D.prototype.drawImage
      const seen = new Set()
      CanvasRenderingContext2D.prototype.drawImage = function (image, ...args) {
        const result = draw.call(this, image, ...args)
        if (this.canvas.matches('main canvas') && image instanceof ImageBitmap) {
          seen.add(image)
          record.first ??= performance.now()
          record.count = seen.size
          if (record.count === 9) record.full ??= performance.now()
        }
        return result
      }
      const fill = CanvasRenderingContext2D.prototype.fillRect
      CanvasRenderingContext2D.prototype.fillRect = function (...args) {
        if (this.canvas.width > 300 && this.canvas.matches('main canvas')) record.canvas ??= performance.now()
        return fill.apply(this, args)
      }
    })
    async function sample(cold = false) {
      await page.goto(url, { waitUntil: 'commit' })
      await page
        .waitForFunction(
          () => window.boardSample?.full && document.querySelector('.tile img')?.naturalWidth,
          null,
          { timeout: 30000 }
        )
        .catch(async (e) => {
          console.error(await page.evaluate(() => window.boardSample))
          throw e
        })
      return page.evaluate((cold) => {
        const nav = performance.getEntriesByType('navigation')[0]
        const resources = performance.getEntriesByType('resource')
        const thumbs = resources.filter((e) => e.name.includes('/api/thumb/'))
        const { canvas, first, full, count, tasks } = window.boardSample
        const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime
        const rounded = Object.fromEntries(
          Object.entries({ ttfb: nav.responseStart, fcp, load: nav.loadEventEnd, canvas, first, full }).map(
            ([k, v]) => [k, Math.round(v)]
          )
        )
        const stats = {
          ...rounded,
          count,
          thumbRequests: thumbs.length,
          thumbTransfers: thumbs.filter((r) => r.transferSize > 0).length,
          tasks
        }
        if (cold)
          stats.resources = resources
            .filter((r) => r.transferSize > 100000 || r.duration > 100)
            .slice(0, 12)
            .map((r) => [
              r.name.split('/').at(-1).split('?')[0].slice(0, 30),
              Math.round(r.startTime),
              Math.round(r.duration),
              Math.round(r.transferSize / 1024)
            ])
        return stats
      }, cold)
    }
    const cold = await sample(true)
    assert.equal(cold.count, 9)
    const warm = []
    for (let i = 0; i < 5; i++) warm.push(await sample())
    // The paint entry may not have arrived yet on very fast cached loads.
    const median = Object.fromEntries(
      Object.keys(cold).flatMap((key) => {
        const values = warm
          .map((stats) => stats[key])
          .filter(Number.isFinite)
          .sort((a, b) => a - b)
        if (!values.length) return []
        const middle = (values.length - 1) / 2
        return [[key, (values[Math.floor(middle)] + values[Math.ceil(middle)]) / 2]]
      })
    )
    console.log(JSON.stringify({ build, cold, warm: median }))
  } finally {
    await cleanup?.()
  }
}
const builds = process.argv.slice(2)
if (!builds.length) builds.push('build')
for (let i = 0; i < Number(process.env.RUNS ?? 1); i++) {
  for (const build of i % 2 ? [...builds].reverse() : builds) await run(build)
}
