import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openEditor } from './editor-session.mjs'
import { isCommand } from './commands.mjs'

async function client(origin, id) {
  const cookie = (await fetch(origin)).headers
    .getSetCookie()
    .find((c) => c.startsWith('openpacket.local='))
    .split(';')[0]
  const request = (path, init = {}) =>
    fetch(origin + '/api/' + path, { ...init, headers: { cookie, 'X-OpenPacket-Workspace': id, ...init.headers } })
  async function call(name, args = {}, status = 200, requestId) {
    const res = await request('execute', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, args, requestId })
    })
    const data = await res.json()
    assert.equal(res.status, status, name + ' ' + JSON.stringify(data).slice(0, 300))
    return data.data ?? data.error
  }
  return { request, call }
}

test(
  'workspace isolation spans project data, memory, receipts, file handles, backups, jobs and events',
  { timeout: 60000 },
  async (t) => {
    const { origin, call, root } = await openEditor(t)
    const first = await call('create_workspace', { name: 'Writing' })
    const second = await call('create_workspace', { name: 'Pitch deck' })
    const a = await client(origin, first.id),
      b = await client(origin, second.id)
    assert.equal((await fetch(origin + '/api/workspace?catalog=1')).status, 403)
    assert.deepEqual(await (await a.request('workspace?catalog=1')).json(), {
      currentId: first.id,
      selectedId: 'default',
      workspaces: [{ id: 'default', name: 'Personal' }, first, second]
    })
    await a.call('create_workspace', { name: '  PITCH DECK  ' }, 409)
    await b.call('rename_workspace', { name: 'Writing' }, 409)
    assert.deepEqual(await b.call('get_workspace'), second)
    assert.deepEqual(await a.call('list_projects'), [])
    assert.deepEqual(await b.call('list_projects'), [])
    assert.equal((await a.request('commands?workspace=' + second.id)).status, 404)
    for (const id of [randomUUID(), '../default', '', 'default&workspace=default'])
      assert.equal((await fetch(origin + '/api/commands?workspace=' + id)).status, 404)
    assert.equal(
      (
        await fetch(origin + '/api/execute', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: 'list_workspaces' })
        })
      ).status,
      403
    )
    const [one, two] = await Promise.all([
      a.call('create_project', { title: 'ORCHID' }, 200, 'same-key'),
      b.call('create_project', { title: 'CACTUS' }, 200, 'same-key')
    ])
    assert.equal(one.pages[0].version, two.pages[0].version)
    assert.notEqual(one.id, two.id)
    assert.equal((await a.call('create_project', { title: 'ORCHID' }, 200, 'same-key')).id, one.id)
    const search = (project, query) => ({ projectId: project.id, scope: 'editor', query, semantic: false })
    await Promise.all(
      [
        [a, one, two],
        [b, two, one]
      ].map(async ([api, own, foreign]) => {
        const args = { projectId: foreign.id }
        const context = await api.call('get_editor_context', { pageId: own.order[0] })
        assert.equal(context.projectId, own.id)
        assert.equal(context.pageId, own.order[0])
        assert.equal(context.pageTitle, own.pages[0].title)
        await api.call('get_editor_context', { pageId: foreign.order[0] }, 404)
        await api.call('get_project', args, 400)
        await api.call('list_assets', args, 404)
        await api.call('search_memory', search(foreign, foreign.title), 400)
        const memory = await api.call('search_memory', search(own, own.title))
        assert.equal(memory.hits[0]?.id, own.order[0])
        assert.deepEqual((await api.call('search_memory', search(own, foreign.title))).hits, [])
        assert.deepEqual(
          (await api.call('list_projects')).map((p) => p.id),
          [own.id]
        )
        const sql = new DatabaseSync(join(root, api === a ? first.id : second.id, 'portfolio.sqlite'), {
          readOnly: true
        })
        try {
          assert.deepEqual(
            sql
              .prepare('SELECT id FROM projects')
              .all()
              .map((p) => p.id),
            [own.id]
          )
        } finally {
          sql.close()
        }
      })
    )
    const thumbnail = async (api, project) => {
      const res = await api.request(
        'thumb/' + project.pages[0].version + '?projectId=' + project.id + '&revision=' + project.revision
      )
      assert.equal(res.status, 200)
      return Buffer.from(await res.arrayBuffer())
    }
    const [personalThumb, deckThumb] = await Promise.all([thumbnail(a, one), thumbnail(b, two)])
    assert.notDeepEqual(personalThumb, deckThumb)
    assert.deepEqual(await thumbnail(a, one), personalThumb)
    const active = await a.call('start_job', { task: { name: 'search_memory', args: search(one, 'ORCHID') } })
    await b.call('get_job', { projectId: one.id, jobId: active.jobId }, 404)
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/WQAAAABJRU5ErkJggg==',
      'base64'
    )
    const uploadId = async (api) =>
      (
        await (
          await api.request('files', {
            method: 'POST',
            headers: { 'content-type': 'application/octet-stream' },
            body: png
          })
        ).json()
      ).fileId
    const fileId = await uploadId(a)
    await b.call('upload_asset', { projectId: two.id, name: 'leak.png', fileId }, 400)
    const { hash } = await a.call('upload_asset', { projectId: one.id, name: 'orchid.png', fileId })
    const path = 'assets/' + hash + '?projectId=' + one.id
    assert.equal((await b.request(path)).status, 404)
    assert.deepEqual(Buffer.from(await (await a.request(path)).arrayBuffer()), png)
    const local = (id) => join(root, id, 'assets', hash.slice(0, 2), hash)
    await assert.rejects(stat(local(second.id)), { code: 'ENOENT' })
    await b.call('upload_asset', { projectId: two.id, name: 'cactus.png', fileId: await uploadId(b) })
    assert.notEqual((await stat(local(first.id))).ino, (await stat(local(second.id))).ino)
    assert.deepEqual(await readFile(local(second.id)), png)
    const backup = await a.call('create_backup', { projectId: one.id })
    assert.ok(backup.download.endsWith('?workspace=' + first.id))
    const part = { fileId: backup.fileId, offset: backup.size - 8, length: 16 }
    await b.call('read_file_chunk', part, 400)
    await b.call('release_file', { fileId: backup.fileId }, 400)
    const last = await a.call('read_file_chunk', part)
    assert.equal(Buffer.from(last.base64, 'base64').length, 8)
    assert.equal(last.nextOffset, backup.size)
    assert.equal(last.eof, true)
    assert.equal(last.sha256, backup.sha256)
    assert.deepEqual(await a.call('read_file_chunk', part), last)
    await a.call('read_file_chunk', { ...part, offset: backup.size + 1 }, 400)
    assert.equal(
      (
        await fetch(origin + backup.download, {
          headers: { cookie: (await fetch(origin)).headers.getSetCookie()[0].split(';')[0] }
        })
      ).status,
      200
    )
    assert.ok(!(await b.request('files/' + backup.fileId)).ok)
    await a.call('read_file_chunk', part, 400)
    const stream = await a.request('events', { signal: AbortSignal.timeout(15000) })
    const reader = stream.body.getReader(),
      decoder = new TextDecoder()
    const event = async () => decoder.decode((await reader.read()).value)
    try {
      await event()
      await b.call('create_project', { title: 'Unrelated change' })
      const updated = await a.call('create_project', { title: 'Writing update' })
      const message = await event()
      assert.match(message, new RegExp(updated.id))
      assert.equal(message.split('data: ').length, 2)
    } finally {
      await reader.cancel()
    }
  }
)

test(
  'gallery switching keeps concurrent tabs, WebMCP, editor and skill links in their own workspace',
  { timeout: 60000 },
  async (t) => {
    const { page, origin, call } = await openEditor(t)
    const home = await call('create_project', { title: 'Private portfolio' })
    const original = await page.context().newPage()
    await original.goto(origin + '/p/' + home.id)
    await page.addInitScript(() => {
      window.registered = {}
      Object.defineProperty(document, 'modelContext', {
        configurable: true,
        value: {
          registerTool(tool) {
            window.registered[tool.name] = tool
          },
          unregisterTool(name) {
            delete window.registered[name]
          }
        }
      })
    })
    page.setDefaultTimeout(12000)
    await page.goto(origin)
    await page.waitForFunction(() => !!window.registered.get_workspace)
    const button = (name) => page.getByRole('button', { name, exact: true })
    const picker = () => page.getByRole('button', { name: /^Workspace / })
    await page.context().clearCookies({ name: 'openpacket.local' })
    const catalog = (url) => new URL(url).searchParams.get('catalog') === '1'
    const catalogRequests = []
    page.on('request', (request) => {
      if (catalog(request.url())) catalogRequests.push(request.url())
    })
    const expired = page.waitForResponse((r) => catalog(r.url()) && r.status() === 403)
    await picker().click()
    await expired
    await page.getByText('MCP and CLI use Personal by default.', { exact: true }).waitFor()
    assert.equal(catalogRequests.length, 2)
    await page.keyboard.press('Escape')
    await page.locator('.workspace-menu').waitFor({ state: 'hidden' })
    await picker().click()
    await page.getByRole('button', { name: 'New workspace' }).click()
    assert.equal(catalogRequests.length, 3)
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('textbox').fill('Studio')
    await dialog.getByRole('button', { name: 'Create', exact: true }).click()
    await page.waitForURL((url) => url.searchParams.has('workspace'))
    const id = new URL(page.url()).searchParams.get('workspace')
    const active = async () => (await (await fetch(origin + '/api/workspace')).json()).id
    assert.equal(await active(), id)
    await page.waitForFunction(() => !!window.registered.get_workspace)
    assert.equal((await page.evaluate(() => window.registered.get_workspace.execute({}))).id, id)
    assert.equal(await page.getByText('Private portfolio', { exact: true }).count(), 0)
    const studio = await client(origin, id)
    assert.equal((await studio.call('get_editor_context')).editors.length, 0)
    assert.equal((await call('get_editor_context')).editors[0].projectId, home.id)
    await picker().click()
    await button('Rename workspace').click()
    await dialog.getByRole('textbox').fill('Pitch decks')
    await dialog.getByRole('button', { name: 'Rename' }).click()
    await page.getByRole('button', { name: 'Workspace Pitch decks' }).waitFor()
    assert.equal((await studio.call('get_workspace')).name, 'Pitch decks')
    const deck = await studio.call('create_project', { title: 'Funding round' })
    const link = page.locator('a[href*="/p/' + deck.id + '"]')
    await link.waitFor()
    assert.ok((await link.getAttribute('href')).includes('workspace=' + id))
    const preview = page.waitForResponse((r) => isCommand(r.request(), 'get_presentation_page') && r.ok())
    await link.click()
    await page.waitForFunction(() => document.querySelector('main canvas')?.width > 300)
    await button('Slide details').click()
    await preview
    await page.waitForFunction(() => !!window.registered.get_editor_context)
    await page.waitForFunction(
      async () => (await window.registered.get_editor_context.execute({})).editors.length === 1
    )
    const context = await page.evaluate(() => window.registered.get_editor_context.execute({}))
    assert.equal(context.workspace.id, id)
    assert.equal(context.editors[0].projectId, deck.id)
    assert.equal((await call('get_editor_context')).editors[0].projectId, home.id)
    assert.equal(new URL(original.url()).searchParams.has('workspace'), false)
    await page.locator('header a[href^="/?workspace="]').click()
    await button('More options').click()
    await page.locator('a[href^="/skills?workspace="]').click()
    await page.locator('a[href^="/?workspace="]').click()
    await picker().click()
    await page.getByText('MCP and CLI use Pitch decks by default.', { exact: true }).waitFor()
    await page.context().clearCookies({ name: 'openpacket.local' })
    await button('Personal').click()
    await page.waitForURL(origin + '/')
    await page.getByText('Private portfolio', { exact: true }).first().waitFor()
    assert.equal(await page.getByText('Funding round', { exact: true }).count(), 0)
    assert.equal(await active(), 'default')
    // A bookmarked tab does not take control until explicitly selected in its menu.
    await page.goto(origin + '/?workspace=' + id)
    await picker().click()
    await page.getByText('MCP and CLI use Personal by default.', { exact: true }).waitFor()
    assert.equal(await active(), 'default')
    await button('Pitch decks').click()
    await page.getByText('MCP and CLI use Pitch decks by default.', { exact: true }).waitFor()
    assert.equal(await active(), id)
  }
)
