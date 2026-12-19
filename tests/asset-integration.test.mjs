import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openEditor, visitProject } from './editor-session.mjs'
import { command, download, isCommand, upload } from './commands.mjs'
import { video } from './video-fixture.mjs'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/WQAAAABJRU5ErkJggg=='
async function drop(page, files) {
  return page
    .locator('canvas')
    .first()
    .evaluate((canvas, files) => {
      const dataTransfer = new DataTransfer()
      for (const [name, data] of files)
        dataTransfer.items.add(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], name))
      const dispatch = (type) =>
        canvas.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }))
      return [dispatch('dragover'), dispatch('drop')]
    }, files)
}

test(
  'file drop, CSS font editing, video frames, SQLite source and offline backups share immutable assets',
  { timeout: 60000 },
  async (t) => {
    const { page, call, origin, directory } = await openEditor(t)
    page.setDefaultTimeout(10000)
    const initial = await call('create_project', {
      title: 'Local files',
      pageSize: { width: 640, height: 360, unit: 'px' }
    })
    const projectId = initial.id,
      pageId = initial.order[0]
    const font = await readFile('node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2')
    await visitProject(page, origin, projectId)
    await page.getByRole('button', { name: 'Project assets' }).waitFor()
    assert.deepEqual(
      await drop(page, [
        ['sample.png', png],
        ['type.woff2', font.toString('base64')],
        ['clip.webm', video],
        ['duplicate.png', png],
        ['ignored.glsl', Buffer.from('void main() {}').toString('base64')]
      ]),
      [false, false]
    )
    const dialog = page.getByRole('dialog')
    await dialog.getByText('clip.webm', { exact: true }).waitFor()
    await dialog.getByText(/ignored.glsl/).waitFor()
    const { assets: allAssets } = await call('list_assets', { projectId })
    const bundled = allAssets.find((asset) => asset.name === 'PretendardVariable.woff2')
    assert.ok(bundled)
    const assets = allAssets.filter((asset) => asset !== bundled)
    assert.equal(assets.length, 3)
    const ref = (type) => 'asset://' + assets.find((asset) => asset.mime === type).hash
    const paths = await readdir(join(directory, 'assets'), { recursive: true, withFileTypes: true })
    assert.equal(paths.filter((entry) => entry.isFile()).length, 4)
    for (const item of assets) {
      const bytes = await readFile(join(directory, 'assets', item.hash.slice(0, 2), item.hash))
      assert.equal(bytes.length, item.size)
    }
    const before = await call('get_page', { projectId, pageId })
    assert.ok(before.css.includes('asset://' + bundled.hash))
    await dialog.getByRole('group', { name: 'type.woff2', exact: true })
      .getByRole('button', { name: 'Apply to current page' }).click()
    await dialog.getByText('Font applied to the current page.').waitFor()
    await page.keyboard.press('Escape')
    const applied = await call('get_page', { projectId, pageId })
    assert.ok(applied.css.includes(before.css))
    assert.ok(applied.css.includes(ref('font/woff2')))
    assert.ok(!applied.css.includes('base64'))
    const glsl = 'precision mediump float; void main(){gl_FragColor=vec4(1.0);}'
    const html = `<h1>Inter 123</h1><img alt="Pixel" src="${ref('image/png')}"><video muted data-frame="0.5" src="${ref('video/webm')}"></video><script type="x-shader/x-fragment" id="frag">${glsl}</script>`
    const css =
      applied.css +
      '\nh1{position:absolute;left:20px;top:12px;font-size:42px;margin:0}video,img{position:absolute;left:20px;top:110px;width:160px;height:120px}img{left:230px}'
    const js = "window.portfolioReady = document.fonts.ready.then(() => document.body.dataset.ready = 'yes')"
    const edited = await call('patch_page', {
      projectId,
      pageId,
      expectedRevision: applied.revision,
      expectedVersion: applied.version,
      operations: [
        { op: 'set', part: 'html', text: html },
        { op: 'set', part: 'css', text: css },
        { op: 'set', part: 'js', text: js }
      ]
    })
    const current = await call('set_page_visibility', {
      projectId,
      pageId,
      expectedRevision: edited.revision,
      visibility: 'public'
    })
    const revision = current.revision
    const resolved = await call('get_presentation_page', { projectId, pageId, revision })
    assert.ok(resolved.html.includes(ref('video/webm')))
    assert.ok(!JSON.stringify(resolved).includes('base64,'))
    const sql = new DatabaseSync(join(directory, 'portfolio.sqlite'), { readOnly: true })
    try {
      assert.deepEqual(
        sql
          .prepare('PRAGMA table_info(assets)')
          .all()
          .map((col) => col.name),
        ['hash', 'mime', 'size']
      )
      const source = JSON.parse(
        sql.prepare('SELECT source FROM versions WHERE version=?').get(resolved.version).source
      )
      assert.ok(source.html.includes(glsl))
      assert.equal(source.js, js)
      assert.ok(source.css.includes(ref('font/woff2')))
    } finally {
      sql.close()
    }
    await page.locator('#slide-' + pageId).click()
    const frame = page.frameLocator('iframe[title="Slide preview"]')
    await frame.locator('video').waitFor()
    const browserResult = await frame.locator('body').evaluate(async (body) => {
      const ready = await window.__portfolioRenderReady
      const video = body.querySelector('video')
      return {
        ready,
        font: [...document.fonts].some((f) => f.status === 'loaded'),
        width: body.querySelector('img').naturalWidth,
        time: video.currentTime,
        paused: video.paused,
        promise: body.dataset.ready
      }
    })
    assert.equal(browserResult.ready.ok, true, JSON.stringify(browserResult.ready))
    assert.equal(browserResult.font, true)
    assert.equal(browserResult.width, 1)
    assert.equal(browserResult.promise, 'yes')
    assert.equal(browserResult.paused, true)
    assert.ok(Math.abs(browserResult.time - 0.5) < 0.03)
    const artifact = await call('export_portfolio', { projectId, revision, pageId, format: 'png', scale: 1 })
    assert.deepEqual(
      artifact.report.issues.filter((issue) => ['media', 'image', 'font'].includes(issue.code)),
      []
    )
    const exported = await download(origin, artifact.fileId)
    // Compare at native artboard size, independent of the editor's fit-to-window scale.
    const iframe = page.locator('iframe[title="Slide preview"]')
    await iframe.evaluate((element) => {
      for (let parent = element.parentElement; parent; parent = parent.parentElement)
        parent.style.cssText +=
          ';transform:none!important;overflow:visible!important;contain:none!important;clip-path:none!important;z-index:10000!important;'
      element.style.cssText =
        'position:fixed;left:0;top:0;width:640px;height:360px;transform:none;z-index:10000;border:0;'
    })
    const browserView = await iframe.screenshot()
    const diff = await page.evaluate(
      async (images) => {
        const pixels = await Promise.all(
          images.map(async (data) => {
            const img = new Image()
            img.src = 'data:image/png;base64,' + data
            await img.decode()
            const canvas = document.createElement('canvas')
            canvas.width = img.width
            canvas.height = img.height
            const ctx = canvas.getContext('2d')
            ctx.drawImage(img, 0, 0)
            return ctx.getImageData(0, 0, img.width, img.height).data
          })
        )
        return pixels[0].length !== pixels[1].length
          ? 1
          : pixels[0].reduce((sum, n, i) => sum + Number(Math.abs(n - pixels[1][i]) > 2), 0) /
              pixels[0].length
      },
      [browserView.toString('base64'), exported.toString('base64')]
    )
    assert.ok(diff < 0.001, 'Different channels between preview and export: ' + diff)
    const backup = await call('create_backup', { projectId })
    const archive = await download(origin, backup.fileId)
    await page.goto('about:blank')
    await rm(join(directory, 'assets'), { recursive: true })
    await command(origin, 'create_backup', { projectId }, 400)
    const restored = await call('restore_backup', { fileId: await upload(origin, archive) })
    const copy = await call('get_project', { projectId: restored.projectId })
    const stored = await call('get_asset', { projectId: copy.id, hash: ref('font/woff2').slice(8) })
    assert.deepEqual(await download(origin, stored.fileId), font)
    const reexport = await call('export_portfolio', {
      projectId: copy.id,
      revision: copy.revision,
      format: 'png',
      scale: 1
    })
    assert.deepEqual(await download(origin, reexport.fileId), exported)
    await visitProject(page, origin, copy.id)
    await page.getByRole('button', { name: 'Project assets' }).click()
    for (const name of ['sample.png', 'clip.webm']) {
      const saved = page.waitForResponse((r) => isCommand(r.request(), 'patch_page') && r.ok())
      const group = dialog.getByRole('group', { name, exact: true })
      await group.getByRole('button', { name: 'Insert on current page' }).click()
      await saved
      await dialog.getByText('Inserted on the current page.').waitFor()
    }
    const inserted = await call('get_page', { projectId: copy.id, pageId: copy.order[0] })
    assert.ok(inserted.html.includes(html))
    assert.equal(inserted.html.split(ref('image/png')).length, 3)
    assert.equal(inserted.html.split(ref('video/webm')).length, 3)
    assert.equal(inserted.css, css)
  }
)
