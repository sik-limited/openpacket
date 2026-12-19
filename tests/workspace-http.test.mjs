import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeCommand, descriptors, tools } from '../src/lib/tools.ts'
import { start } from './gateway-session.mjs'

test('all command schemas and denied operations agree across direct and compact access in a named workspace', async (t) => {
  const { call, origin, env } = await start(t)
  const { id } = await call('create_workspace', { name: 'Separate' }, 200, true)
  for (const [profile, token, count] of [
    ['public', null, 5],
    ['standard', env.OPENPACKET_EDITOR_TOKEN, 81],
    ['management', env.OPENPACKET_ADMIN_TOKEN, 100]
  ]) {
    const headers = { 'X-OpenPacket-Workspace': id, ...(token && { authorization: 'Bearer ' + token }) }
    const request = async (path, body) => {
      const response = await fetch(origin + '/api/' + path, {
        headers: { ...headers, 'content-type': 'application/json' },
        ...(body && { method: 'POST', body: JSON.stringify(body) })
      })
      assert.equal(response.headers.get('X-OpenPacket-Workspace'), id)
      assert.match(response.headers.get('Vary'), /X-OpenPacket-Workspace/i)
      return response
    }
    const direct = descriptors('direct', profile)
    assert.equal(direct.length, count)
    for (const mode of ['direct', 'compact']) {
      const list = await (await request('commands?mode=' + mode)).json()
      assert.deepEqual(list.tools, descriptors(mode, profile))
    }
    const allowed = direct.map((d) => d.name)
    const listing = await (await request('execute', { name: 'find_commands', args: { limit: 100 } })).json()
    assert.deepEqual(
      listing.data.commands.map((c) => c.name),
      allowed
    )
    for (const [name, tool] of Object.entries(tools)) {
      const detail = await request('commands/' + name)
      const compact = await request('execute', { name: 'describe_command', args: { name } })
      if (allowed.includes(name)) {
        const expected = describeCommand(name, profile)
        assert.deepEqual(await detail.json(), expected)
        assert.deepEqual((await compact.json()).data, expected)
      } else {
        const action = { name, args: {} }
        const wrapped = { name: tool.mutate ? 'change_portfolio' : 'read_portfolio', args: action }
        for (const response of [
          detail,
          compact,
          await request('execute', action),
          await request('execute', wrapped)
        ]) {
          assert.equal(response.status, 403, profile + ' ' + name)
          assert.equal((await response.json()).error.code, 'forbidden')
        }
      }
    }
    const unknown = await request('commands/missing')
    assert.equal(unknown.status, 404)
    assert.equal((await unknown.json()).error.code, 'unknown_command')
  }
})

test('resolved routes enforce workspace, origin, viewer and stream target checks even with encoded segments', async (t) => {
  const { call, origin, env } = await start(t)
  const other = await call('create_workspace', { name: 'Pitch' }, 200, true)
  const project = await call('create_project', { title: 'Private' })
  const admin = { authorization: 'Bearer ' + env.OPENPACKET_ADMIN_TOKEN }
  const editor = { authorization: 'Bearer ' + env.OPENPACKET_EDITOR_TOKEN }
  const check = async (path, expected, headers = {}, method = 'GET') => {
    const response = await fetch(origin + path, { headers, method, redirect: 'manual' })
    await response.body?.cancel()
    assert.equal(response.status, expected, path)
  }
  for (const path of [
    '/api/events',
    '/api/%65vents',
    '/%61pi/events',
    '/api/skills/%65vents',
    '/api/%73kills/events',
    '/api/%61ssets/foo',
    '/api/%74humb/1'
  ])
    await check(path, 403)
  await check('/api/skills/%65vents', 403, editor)
  await check('/%61pi/commands', 403, { ...admin, origin: 'https://example.org' })
  await check('/api/%65xecute', 415, { ...admin, origin }, 'POST')
  await check('/api/events?id=' + project.id, 200, editor)
  await check('/api/%65vents?id=' + project.id, 200, editor)
  await check('/api/events?id=' + project.id, 404, { ...admin, 'X-OpenPacket-Workspace': other.id })
  await check('/api/events?id=', 400, editor)
  await check('/api/events?id=' + project.id + '&id=' + project.id, 400, editor)
  await check('/api/assets/foo?projectId=x&projectId=y', 400, admin)
  await check('/api/thumb/1?projectId=', 400, admin)
  await check('/api/events?workspace=' + other.id, 404, { ...admin, 'X-OpenPacket-Workspace': 'default' })
  await check('/api/events?workspace=default&workspace=default', 404, admin)
  await check('/api/events?workspace=', 404, admin)
  await check('/api/events?workspace=' + other.id, 200, { ...admin, 'X-OpenPacket-Workspace': other.id })
})
