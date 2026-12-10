import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFile } from 'node:child_process'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import {
  ResourceUpdatedNotificationSchema,
  ResourceListChangedNotificationSchema
} from '@modelcontextprotocol/sdk/types.js'
import { start } from './gateway-session.mjs'

const exec = promisify(execFile)
async function until(predicate, label, timeout = 8000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (predicate()) return
    await delay(40)
  }
  assert.fail('Timed out waiting for ' + label)
}
function parseTool(result) {
  return JSON.parse(result.content[0].text)
}
async function createClient(env, t, mode, pinned) {
  const client = new Client({ name: 'workspace-follow-test', version: '1' })
  const settings = { ...env }
  if (pinned) settings.OPENPACKET_WORKSPACE = pinned
  else delete settings.OPENPACKET_WORKSPACE
  if (mode) settings.OPENPACKET_MCP_MODE = mode
  else delete settings.OPENPACKET_MCP_MODE
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: ['scripts/mcp.mjs'], env: settings })
  )
  t.after(() => client.close())
  return client
}
async function invoke(client, name, args = {}, expectedError) {
  const result = await client.callTool({ name, arguments: args })
  const value = parseTool(result)
  if (expectedError) {
    assert.equal(result.isError, true, JSON.stringify(value))
    assert.equal(value.code, expectedError)
  } else assert.ok(!result.isError, JSON.stringify(value))
  return value
}
function workspaceApi(origin, token) {
  const headers = {
    'content-type': 'application/json',
    ...(token ? { authorization: 'Bearer ' + token } : {})
  }
  return {
    get: () => fetch(origin + '/api/workspace', { headers }),
    select: (id) =>
      fetch(origin + '/api/workspace', { method: 'POST', headers, body: JSON.stringify({ id }) })
  }
}
async function scoped(origin, token, id, name, args = {}) {
  const response = await fetch(origin + '/api/execute?workspace=' + encodeURIComponent(id), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: JSON.stringify({ name, args })
  })
  const data = await response.json()
  assert.equal(response.status, 200, JSON.stringify(data))
  return data.data
}

test(
  'active workspace follows across CLI, MCP, resources and watch; pinned clients stay isolated',
  { timeout: 45000 },
  async (t) => {
    const { call, origin, env } = await start(t)
    const management = workspaceApi(origin, env.OPENPACKET_ADMIN_TOKEN),
      anonymous = workspaceApi(origin)
    assert.deepEqual(await (await anonymous.get()).json(), { id: 'default', selection: null })
    assert.equal((await anonymous.select('default')).status, 403)
    const before = await (await management.get()).json()
    assert.equal(before.id, 'default')
    assert.ok(Object.hasOwn(before, 'selection'))
    const other = await call('create_workspace', { name: 'Follow destination' }, 200, true)
    const old = await scoped(origin, env.OPENPACKET_ADMIN_TOKEN, 'default', 'create_project', {
      title: 'Old workspace'
    })
    const fresh = await scoped(origin, env.OPENPACKET_ADMIN_TOKEN, other.id, 'create_project', {
      title: 'New workspace'
    })
    const cli = async (args, overrides = {}) => {
      const result = await exec(process.execPath, ['scripts/openpacket.mjs', ...args], {
        env: { ...env, ...overrides }
      })
      return JSON.parse(result.stdout)
    }
    assert.equal((await cli(['call', 'get_workspace'])).id, 'default')
    const client = await createClient(env, t)
    assert.equal((await invoke(client, 'get_workspace')).id, 'default')
    const pinned = await createClient(env, t, undefined, 'default')
    assert.equal((await invoke(pinned, 'get_workspace')).id, 'default')
    const oldUri = `openpacket://workspaces/default/projects/${old.id}`
    const newUri = `openpacket://workspaces/${other.id}/projects/${fresh.id}`
    assert.ok(
      (await client.listResources()).resources.some((resource) => resource.uri === 'openpacket://workspace')
    )
    assert.ok((await client.listResources()).resources.some((resource) => resource.uri === oldUri))
    const updated = [],
      lists = []
    client.setNotificationHandler(ResourceUpdatedNotificationSchema, ({ params }) => updated.push(params.uri))
    client.setNotificationHandler(ResourceListChangedNotificationSchema, () => lists.push(true))
    await client.subscribeResource({ uri: 'openpacket://workspace' })
    await client.subscribeResource({ uri: oldUri })
    assert.equal(
      JSON.parse((await client.readResource({ uri: 'openpacket://workspace' })).contents[0].text).id,
      'default'
    )
    const watcher = spawn(process.execPath, ['scripts/openpacket.mjs', 'watch'], {
      env,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    t.after(() => watcher.kill('SIGKILL'))
    const events = []
    const lines = createInterface({ input: watcher.stdout })
    t.after(() => lines.close())
    lines.on('line', (line) => events.push(JSON.parse(line)))
    await until(() => events.some((event) => event.id === '' && event.revision === 0), 'initial watch event')
    const changed = await management.select(other.id)
    assert.equal(changed.status, 200)
    const selection = await changed.json()
    assert.equal(selection.id, other.id)
    assert.ok(Object.hasOwn(selection, 'selection'))
    assert.equal((await (await management.get()).json()).id, other.id)
    assert.deepEqual(await (await anonymous.get()).json(), { id: 'default', selection: null })
    await until(
      () => events.some((event) => event.event === 'workspace' && event.workspaceId === other.id),
      'watch switch'
    )
    await until(() => updated.includes('openpacket://workspace'), 'workspace resource update')
    await until(() => lists.length > 0, 'resource list change')
    const stale = await invoke(
      client,
      'rename_project',
      { projectId: fresh.id, expectedRevision: fresh.revision, title: 'stale' },
      'conversation_workspace_mismatch'
    )
    assert.equal(stale.code, 'conversation_workspace_mismatch')
    await assert.rejects(client.readResource({ uri: oldUri }))
    assert.deepEqual((await client.listResources()).resources.map(({ uri }) => uri), ['openpacket://workspace'])
    const nextClient = await createClient(env, t)
    const resources = (await nextClient.listResources()).resources.map(({ uri }) => uri)
    assert.ok(resources.includes(newUri))
    assert.ok(!resources.includes(oldUri))
    assert.equal((await invoke(nextClient, 'get_workspace')).id, other.id)
    assert.equal(
      JSON.parse((await nextClient.readResource({ uri: 'openpacket://workspace' })).contents[0].text).id,
      other.id
    )
    const next = await invoke(nextClient, 'rename_project', {
      projectId: fresh.id,
      expectedRevision: fresh.revision,
      title: 'accepted'
    })
    assert.equal(next.revision, fresh.revision + 1)
    assert.equal((await invoke(pinned, 'get_workspace')).id, 'default')
    assert.ok((await pinned.listResources()).resources.some((resource) => resource.uri === oldUri))
    assert.equal((await cli(['call', 'get_workspace'])).id, other.id)
    assert.equal((await cli(['--workspace', 'default', 'call', 'get_workspace'])).id, 'default')
    assert.equal((await cli(['call', 'get_workspace'], { OPENPACKET_WORKSPACE: 'default' })).id, 'default')
    assert.equal(
      (await cli(['call', 'get_workspace'], { OPENPACKET_URL: origin + '/?workspace=default' })).id,
      'default'
    )
    const mark = events.length
    const pinnedChange = await invoke(pinned, 'rename_project', {
      projectId: old.id,
      expectedRevision: old.revision,
      title: 'Old edit'
    })
    assert.equal(pinnedChange.revision, old.revision + 1)
    await scoped(origin, env.OPENPACKET_ADMIN_TOKEN, other.id, 'rename_project', {
      projectId: fresh.id,
      expectedRevision: next.revision,
      title: 'New edit'
    })
    await until(
      () => events.slice(mark).some((event) => event.id === fresh.id && event.revision === next.revision + 1),
      'new workspace edit'
    )
    await delay(300)
    assert.ok(
      !events.slice(mark).some((event) => event.id === old.id),
      'old workspace events leaked after rebinding'
    )
    watcher.kill('SIGINT')
    await new Promise((resolve) => watcher.once('exit', resolve))
  }
)

test(
  'compact MCP requires a fresh session after switching workspaces',
  { timeout: 30000 },
  async (t) => {
    const { call, origin, env } = await start(t)
    const other = await call('create_workspace', { name: 'Compact destination' }, 200, true)
    const project = await scoped(origin, env.OPENPACKET_ADMIN_TOKEN, other.id, 'create_project', {
      title: 'Compact project'
    })
    const client = await createClient(env, t, 'compact')
    assert.equal((await invoke(client, 'read_portfolio', { name: 'get_workspace', args: {} })).id, 'default')
    const updated = []
    client.setNotificationHandler(ResourceUpdatedNotificationSchema, ({ params }) => updated.push(params.uri))
    await client.subscribeResource({ uri: 'openpacket://workspace' })
    assert.equal((await workspaceApi(origin, env.OPENPACKET_ADMIN_TOKEN).select(other.id)).status, 200)
    await until(() => updated.includes('openpacket://workspace'), 'compact workspace update')
    const args = {
      name: 'rename_project',
      args: { projectId: project.id, expectedRevision: project.revision, title: 'Changed' }
    }
    await invoke(client, 'change_portfolio', args, 'conversation_workspace_mismatch')
    const nextClient = await createClient(env, t, 'compact')
    assert.equal((await invoke(nextClient, 'read_portfolio', { name: 'get_workspace', args: {} })).id, other.id)
    assert.equal((await invoke(nextClient, 'change_portfolio', args)).revision, project.revision + 1)
  }
)

test('returning to the same workspace invalidates earlier requests without changing pinned clients', async (t) => {
  const { env, origin, call } = await start(t)
  const admin = workspaceApi(origin, env.OPENPACKET_ADMIN_TOKEN)
  const other = await call('create_workspace', { name: 'Round trip' }, 200, true)
  const before = await (await admin.get()).json()
  const client = await createClient(env, t)
  assert.deepEqual(await (await admin.select('default')).json(), before)
  assert.equal((await workspaceApi(origin, env.OPENPACKET_EDITOR_TOKEN).select(other.id)).status, 403)
  assert.equal((await admin.select('unknown')).status, 404)
  assert.deepEqual(await (await admin.get()).json(), before)
  assert.equal((await admin.select(other.id)).status, 200)
  const after = await (await admin.select('default')).json()
  assert.notEqual(after.selection, before.selection)
  const stale = await fetch(origin + '/api/execute', {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + env.OPENPACKET_EDITOR_TOKEN,
      'content-type': 'application/json',
      'X-OpenPacket-Workspace': before.id,
      'X-OpenPacket-Selection': before.selection
    },
    body: JSON.stringify({ name: 'create_project', args: { title: 'Unintended edit' } })
  })
  assert.equal(stale.status, 409)
  assert.equal((await stale.json()).error.code, 'workspace_changed')
  await invoke(client, 'create_project', { title: 'Unintended edit' }, 'workspace_changed')
  assert.deepEqual(await call('list_projects'), [])
  assert.equal((await invoke(client, 'get_editor_context')).workspace.id, 'default')
  assert.equal((await invoke(client, 'create_project', { title: 'Fresh edit' })).title, 'Fresh edit')
})
