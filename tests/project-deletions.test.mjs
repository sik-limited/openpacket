import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { stat } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { start } from './gateway-session.mjs'
import { openEditor } from './editor-session.mjs'

test('pending deletions are private and reversible for 24 hours, then purge on restart', async (t) => {
  const { origin, call, env } = await start(t, false, { OPENPACKET_SAMPLES: 'on' })
  const [sample] = await call('list_projects', {}, 200, true)
  const keeper = await call('create_project', { title: 'Keep this' }, 200, true)
  const own = await call('create_project', { title: 'To delete' }, 200, true)
  const authorization = 'Bearer ' + env.OPENPACKET_ADMIN_TOKEN
  const assetResponse = (projectId, hash) =>
    fetch(origin + '/api/assets/' + hash + '?projectId=' + projectId, { headers: { authorization } })
  const upload = async (projectId, bytes, name) => {
    const response = await fetch(origin + '/api/files', {
      method: 'POST', headers: { authorization, 'content-type': 'application/octet-stream' }, body: bytes
    })
    assert.equal(response.status, 200, await response.clone().text())
    return call('upload_asset', { projectId, name, fileId: (await response.json()).fileId }, 200, true)
  }
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/WQAAAABJRU5ErkJggg==',
    'base64'
  )
  const shared = await upload(own.id, png, 'shared.png')
  await upload(keeper.id, png, 'shared.png')
  const privateAsset = await upload(own.id, Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1"/></svg>'
  ), 'private.svg')
  const request = async (method, project = own, management = true, status = 200, base = origin) => {
    const revision = { id: project.id, revision: project.revision }
    const res = await fetch(base + '/api/project-deletions' + (method === 'DELETE' ? '?' + new URLSearchParams(revision) : ''), {
      method,
      headers: {
        authorization: 'Bearer ' + (management ? env.OPENPACKET_ADMIN_TOKEN : env.OPENPACKET_EDITOR_TOKEN),
        'content-type': 'application/json'
      },
      ...(method === 'POST' ? { body: JSON.stringify(revision) } : {})
    })
    assert.equal(res.status, status)
    return res.json()
  }
  await request('POST', sample, true, 404)
  await request('POST', own, false, 403)
  await request('POST', { ...own, revision: own.revision + 1 }, true, 409)
  const before = Date.now()
  const pending = await request('POST')
  assert.equal(pending.title, own.title)
  assert.ok(pending.deleteAt >= before + 86400000 && pending.deleteAt <= Date.now() + 86400000)
  assert.deepEqual(await request('POST'), pending)
  assert.deepEqual(await request('GET'), [pending])
  await request('GET', own, false, 403)
  await request('DELETE', own, false, 403)
  assert.equal((await call('list_projects', {}, 200, true)).some(({ id }) => id === own.id), false)
  await call('get_project', { projectId: own.id }, 400, true)
  await call('get_project', { projectId: own.id, atRevision: own.revision }, 400, true)
  assert.equal((await assetResponse(own.id, privateAsset.hash)).status, 404)

  const restored = await request('DELETE')
  assert.equal(restored.revision, own.revision + 1)
  assert.deepEqual((await call('get_project', { projectId: own.id }, 200, true)).pages, own.pages)
  assert.equal((await assetResponse(own.id, privateAsset.hash)).status, 200)
  assert.deepEqual(await request('GET'), [])
  await request('POST', restored)

  const sql = new DatabaseSync(join(env.OPENPACKET_DATA, 'default', 'portfolio.sqlite'))
  t.after(() => sql.close())
  sql.prepare('UPDATE project_deletions SET delete_at=? WHERE id=?').run(Date.now() - 1, own.id)
  await request('DELETE', restored, true, 404)
  const reopened = await start(t, false, { OPENPACKET_DATA: env.OPENPACKET_DATA })
  for (let attempt = 0; attempt < 40 && sql.prepare('SELECT 1 FROM assets WHERE hash=?').get(privateAsset.hash); attempt++)
    await delay(100)
  assert.equal(sql.prepare('SELECT 1 FROM project_deletions WHERE id=?').get(own.id), undefined)
  assert.equal(sql.prepare('SELECT 1 FROM history WHERE project=?').get(own.id), undefined)
  const version = own.pages[0].version
  assert.ok([undefined, 'null'].includes(sql.prepare('SELECT source FROM versions WHERE version=?').get(version)?.source))
  const assetPath = (hash) => join(env.OPENPACKET_DATA, 'default', 'assets', hash.slice(0, 2), hash)
  await assert.rejects(stat(assetPath(privateAsset.hash)), { code: 'ENOENT' })
  assert.ok((await stat(assetPath(shared.hash))).isFile())
  assert.equal((await reopened.call('get_project', { projectId: keeper.id }, 200, true)).title, keeper.title)
  const next = await reopened.call('create_project', { title: 'New document' }, 200, true)
  assert.ok(next.pages[0].version > version)
})

test('the gallery moves a deleted project into Scheduled for deletion and restores it', async (t) => {
  const { page, origin, call } = await openEditor(t)
  const project = await call('create_project', { title: 'My project' })
  const resume = await call('create_project', { title: 'My resume', type: 'resume' })
  const heading = page.getByRole('heading', { level: 1 }).locator('sup')
  const filters = page.getByRole('group', { name: 'Project filters' })
  const all = filters.getByRole('button', { name: 'All', exact: true })
  const portfolios = filters.getByRole('button', { name: /^Portfolios/ })
  const resumes = filters.getByRole('button', { name: /^Resumes/ })
  const trigger = filters.getByRole('button', { name: /^Scheduled for deletion/ })
  const initialRefresh = page.waitForResponse((response) => response.url().endsWith('/api/project-deletions'))
  await page.goto(origin)
  await initialRefresh
  assert.equal(await heading.textContent(), '3')
  assert.equal(await all.locator('sup').count(), 0)
  assert.equal(await portfolios.locator('sup').textContent(), '2')
  assert.equal(await resumes.locator('sup').textContent(), '1')
  assert.equal(await trigger.count(), 0)
  const schedule = async (title) => {
    await page.getByRole('button', { name: `Delete “${title}”`, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: `Delete “${title}”?` })
    await dialog.getByText(/You can restore it for 24 hours/).waitFor()
    await dialog.getByRole('button', { name: 'Schedule deletion', exact: true }).click()
    await page.locator('.deletion-list').getByRole('heading', { name: title, exact: true }).waitFor()
  }
  await schedule(project.title)
  assert.equal(await trigger.getAttribute('aria-pressed'), 'true')
  assert.equal(await trigger.locator('sup').textContent(), '1')
  assert.equal(await portfolios.locator('sup').textContent(), '1')
  assert.equal(await page.locator('#project-' + project.id).count(), 0)
  await all.click()
  await schedule(resume.title)
  assert.equal(await trigger.locator('sup').textContent(), '2')
  assert.equal(await resumes.locator('sup').textContent(), '0')
  const refreshed = page.waitForResponse((response) => response.url().endsWith('/api/project-deletions'))
  await page.reload()
  await refreshed
  assert.equal(await page.locator('#project-' + project.id).count(), 0)
  await trigger.click()
  await page.getByRole('button', { name: 'Restore “My resume”' }).click()
  await page.getByRole('button', { name: 'Restore “My resume”' }).waitFor({ state: 'hidden' })
  assert.equal(await trigger.getAttribute('aria-pressed'), 'true')
  assert.equal(await trigger.locator('sup').textContent(), '1')
  assert.equal(await resumes.locator('sup').textContent(), '1')
  await page.getByRole('button', { name: 'Restore “My project”' }).click()
  await page.locator('#project-' + project.id).waitFor()
  assert.equal(await trigger.count(), 0)
  assert.equal(await all.getAttribute('aria-pressed'), 'true')
  const restored = await call('get_project', { projectId: project.id })
  assert.equal(restored.revision, project.revision + 1)

  await schedule(project.title)
  await trigger.click()
  const query = new URLSearchParams({ id: project.id, revision: String(restored.revision) })
  const status = await page.evaluate(async (query) =>
    (await fetch('/api/project-deletions?' + query, { method: 'DELETE' })).status, query.toString())
  assert.equal(status, 200)
  await trigger.waitFor({ state: 'hidden' })
  await page.locator('#project-' + project.id).waitFor()
  assert.equal(await all.getAttribute('aria-pressed'), 'true')
  await page.waitForFunction(() => document.activeElement?.textContent?.trim() === 'All')
})
