import assert from 'node:assert/strict'
import { test } from 'node:test'
import { start } from './gateway-session.mjs'

test('a new gallery seeds one complete painter portfolio and its local artworks', async (t) => {
  const { call, origin, env } = await start(t, false, { OPENPACKET_SAMPLES: 'on' })
  const [sample, ...others] = await call('list_projects', {}, 200, true)
  assert.deepEqual(others, [])
  assert.equal(sample.sample, true)
  assert.equal(sample.count, 16)

  const project = await call('get_project', { projectId: sample.id }, 200, true)
  const titles = project.order.map((id) => project.pages.find((page) => page.id === id).title)
  assert.equal(titles[1], 'Rooms for Late Light')
  assert.equal(titles[5], 'Between Stops')
  assert.equal(titles[11], 'At the Table')
  assert.equal(project.pages.every((page) => page.visibility === 'public'), true)

  const { assets } = await call('list_assets', { projectId: sample.id }, 200, true)
  assert.equal(assets.length, 13)
  assert.ok(assets.every(({ mime, size }) => mime === 'image/webp' && size <= 800_000))
  const painting = assets.find(({ name }) => name === 'rooms-for-late-light.webp')
  assert.ok(painting)
  const coverWork = await call('get_page', { projectId: sample.id, pageId: project.order[1] }, 200, true)
  assert.ok(coverWork.html.includes(`asset://${painting.hash}`))
  assert.ok(coverWork.html.includes('60 × 90 cm'))
  const response = await fetch(`${origin}/api/assets/${painting.hash}?projectId=${sample.id}`, {
    headers: { authorization: 'Bearer ' + env.OPENPACKET_ADMIN_TOKEN }
  })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'image/webp')
  assert.equal((await response.arrayBuffer()).byteLength, painting.size)
  assert.deepEqual(await call('list_projects', {}, 200, true), [sample])

  const remove = (id, revision, token = env.OPENPACKET_ADMIN_TOKEN) =>
    fetch(origin + '/api/samples/' + id + '?revision=' + revision, {
      method: 'DELETE',
      headers: { authorization: 'Bearer ' + token, origin }
    })
  assert.equal((await remove(sample.id, sample.revision, env.OPENPACKET_EDITOR_TOKEN)).status, 403)
  assert.equal((await remove(sample.id, sample.revision + 1)).status, 409)
  assert.equal((await remove(sample.id, sample.revision)).status, 204)
  assert.deepEqual(await call('list_projects', {}, 200, true), [])

  const reopened = await start(t, false, {
    OPENPACKET_DATA: env.OPENPACKET_DATA,
    OPENPACKET_SAMPLES: 'on'
  })
  assert.deepEqual(await reopened.call('list_projects', {}, 200, true), [])
  const personal = await call('create_project', { title: 'My portfolio' }, 200, true)
  assert.equal((await remove(personal.id, personal.revision)).status, 404)
  assert.equal((await call('get_project', { projectId: personal.id }, 200, true)).title, 'My portfolio')
})
