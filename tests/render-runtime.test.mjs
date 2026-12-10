import './korean-locale.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { frame } from '../src/lib/render.ts'
import { prepareMedia } from '../src/lib/render-runtime.ts'

import { video } from './video-fixture.mjs'
const source = (html, js = '') => ({ title: 'runtime', html, css: '', js, notes: '' })
test(
  'preview and output frames wait for promised content and the chosen video frame',
  { timeout: 30000 },
  async (t) => {
    const browser = await chromium.launch({
      channel: existsSync(chromium.executablePath()) ? 'chromium' : 'chrome'
    })
    t.after(() => browser.close())
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end('<iframe sandbox="allow-scripts"></iframe>')
    }).listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => server.close())
    const origin = `http://127.0.0.1:${server.address().port}`
    const page = await browser.newPage()
    const slide = source(
      `<video src="data:video/webm;base64,${video}" data-frame="0.5" autoplay loop muted playsinline></video><p id="ready">loading</p>`,
      `window.portfolioReady = new Promise(resolve => setTimeout(() => { document.querySelector('#ready').textContent = 'ready'; resolve() }, 30));`
    )
    async function open(exporting) {
      await page.goto(origin)
      await page
        .locator('iframe')
        .evaluate((element, html) => (element.srcdoc = html), frame(slide, exporting))
      const inner = page.frameLocator('iframe')
      await inner.locator('#ready').waitFor()
      return inner.locator('body').evaluate(async () => {
        const result = await window.__portfolioRenderReady
        const v = document.querySelector('video')
        return {
          result,
          text: document.querySelector('#ready').textContent,
          time: v.currentTime,
          paused: v.paused
        }
      })
    }
    const preview = await open(false),
      output = await open(true)
    for (const actual of [preview, output]) {
      assert.equal(actual.result.ok, true, JSON.stringify(actual.result))
      assert.equal(actual.text, 'ready')
      assert.equal(actual.paused, true)
      assert.ok(Math.abs(actual.time - 0.5) < 0.03)
    }
  }
)
test('static editing frames do not receive runtime scripts', () => {
  const html = frame(source('<p id="x">editable</p>'), false, false)
  assert.doesNotMatch(html, /__portfolioRenderReady|<script/i)
})

test('broken media is reported without stalling the frame', { timeout: 30000 }, async (t) => {
  const browser = await chromium.launch({
    channel: existsSync(chromium.executablePath()) ? 'chromium' : 'chrome'
  })
  t.after(() => browser.close())
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end('<iframe sandbox="allow-scripts"></iframe>')
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const page = await browser.newPage()
  await page.goto(`http://127.0.0.1:${server.address().port}`)
  await page
    .locator('iframe')
    .evaluate(
      (element, html) => (element.srcdoc = html),
      frame(source('<video src="data:video/webm;base64,YmFk" data-frame="1"></video>'))
    )
  const body = page.frameLocator('iframe').locator('body')
  await body.waitFor()
  const result = await body.evaluate(() => window.__portfolioRenderReady)
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((failure) => failure.kind === 'video'))
})

test('script readiness failures are reported', { timeout: 30000 }, async (t) => {
  const browser = await chromium.launch({
    channel: existsSync(chromium.executablePath()) ? 'chromium' : 'chrome'
  })
  t.after(() => browser.close())
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end('<iframe sandbox="allow-scripts"></iframe>')
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const page = await browser.newPage()
  await page.goto(`http://127.0.0.1:${server.address().port}`)
  await page
    .locator('iframe')
    .evaluate(
      (element, html) => (element.srcdoc = html),
      frame(source('<p>test</p>', `window.portfolioReady = Promise.reject(new Error('broken'));`))
    )
  const body = page.frameLocator('iframe').locator('body')
  await body.waitFor()
  const result = await body.evaluate(() => window.__portfolioRenderReady)
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((failure) => failure.kind === 'script'))
})

test(
  'parent prepares a script-free editable frame without injecting code or exposing image data',
  { timeout: 30000 },
  async (t) => {
    const browser = await chromium.launch({
      channel: existsSync(chromium.executablePath()) ? 'chromium' : 'chrome'
    })
    t.after(() => browser.close())
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end('<iframe sandbox="allow-same-origin"></iframe>')
    }).listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => server.close())
    const page = await browser.newPage()
    await page.goto(`http://127.0.0.1:${server.address().port}`)
    const html = frame(
      source(
        `<video src="data:video/webm;base64,${video}" data-frame="0.5" autoplay muted></video><img src="data:image/png;base64,c2VjcmV0LWRhdGE=">`
      ),
      false,
      false
    )
    const result = await page.evaluate(
      async ({ html, source }) => {
        const iframe = document.querySelector('iframe')
        const loaded = new Promise((resolve) => (iframe.onload = resolve))
        iframe.srcdoc = html
        await loaded
        const doc = iframe.contentDocument
        const prepare = (0, eval)('(' + source + ')')
        const result = await prepare(doc, iframe.contentWindow, false)
        return {
          result,
          scripts: doc.scripts.length,
          time: doc.querySelector('video').currentTime,
          paused: doc.querySelector('video').paused
        }
      },
      { html, source: prepareMedia.toString() }
    )
    assert.equal(result.scripts, 0)
    assert.equal(result.paused, true)
    assert.ok(Math.abs(result.time - 0.5) < 0.03)
    assert.equal(result.result.ok, false)
    assert.ok(result.result.failures.some((failure) => failure.kind === 'image'))
    assert.doesNotMatch(JSON.stringify(result.result), /c2VjcmV0LWRhdGE/)
  }
)
