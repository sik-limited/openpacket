import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const exec = promisify(execFile)
const workspaceA = '11111111-1111-4111-8111-111111111111'
const workspaceB = '22222222-2222-4222-8222-222222222222'
const absent = '33333333-3333-4333-8333-333333333333'
const fileId = '44444444-4444-4444-8444-444444444444'
async function fixture(t) {
  const seen = []
  let responseWorkspace
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks),
      workspace = req.headers['x-openpacket-workspace']
    seen.push({ workspace, path: req.url, method: req.method, body })
    if (responseWorkspace !== null) res.setHeader('X-OpenPacket-Workspace', responseWorkspace ?? workspace)
    const send = (value, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(value))
    }
    if (![workspaceA, workspaceB, 'default'].includes(workspace))
      return send({ ok: false, error: { code: 'not_found', message: 'Unknown workspace' } }, 404)
    if (req.url === '/api/workspace') return send({ id: 'default', selection: 'a'.repeat(32) })
    if (req.url === '/api/workspace?watch=1') {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('data: ' + JSON.stringify({ id: 'default', selection: 'a'.repeat(32) }) + '\n\n')
      return
    }
    if (req.url.startsWith('/api/commands'))
      return send({
        tools: [{ name: 'get_workspace', description: 'workspace', inputSchema: { type: 'object' } }]
      })
    if (req.url === '/api/pair') return send({ ticket: 'a'.repeat(64) })
    if (req.url === '/api/files' && req.method === 'POST') return send({ fileId })
    if (req.url === '/api/files/' + fileId) {
      res.writeHead(200, { 'content-type': 'application/octet-stream' })
      return res.end('workspace-file')
    }
    if (req.url.startsWith('/api/events') || req.url === '/api/skills/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
      res.write('data: {"revision":1}\n\n')
      return
    }
    if (req.url === '/api/execute') {
      const { name } = JSON.parse(body.toString())
      const data =
        name === 'find_commands'
          ? { commands: [{ name: 'list_projects' }, { name: 'list_skill_files' }] }
          : name === 'list_projects'
            ? [{ id: 'project1', title: 'Project' }]
            : name === 'list_skill_files'
              ? { skills: [] }
              : name === 'upload_asset'
                ? { fileId }
                : { id: workspace, name }
      return send({ ok: true, data })
    }
    return send({ error: { message: 'unknown path' } }, 404)
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.closeAllConnections())
  t.after(() => new Promise((resolve) => server.close(resolve)))
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    seen,
    setResponseWorkspace: (id) => {
      responseWorkspace = id
    }
  }
}

test('CLI selects the workspace for commands, file transfers, pairing and watch', async (t) => {
  const { origin, seen } = await fixture(t),
    dir = await mkdtemp(join(tmpdir(), 'workspace-clients-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const env = { ...process.env, OPENPACKET_URL: origin, OPENPACKET_WORKSPACE: workspaceA }
  const cli = (...args) => exec(process.execPath, ['scripts/openpacket.mjs', ...args], { env })
  assert.equal(JSON.parse((await cli('call', 'get_workspace')).stdout).id, workspaceA)
  const defaultEnv = { ...env }
  delete defaultEnv.OPENPACKET_WORKSPACE
  assert.equal(
    JSON.parse(
      (await exec(process.execPath, ['scripts/openpacket.mjs', 'call', 'get_workspace'], { env: defaultEnv }))
        .stdout
    ).id,
    'default'
  )
  const badEnv = { ...env, OPENPACKET_WORKSPACE: 'invalid' }
  assert.equal(
    JSON.parse(
      (
        await exec(
          process.execPath,
          ['scripts/openpacket.mjs', 'call', 'get_workspace', '--workspace', workspaceB],
          { env: badEnv }
        )
      ).stdout
    ).id,
    workspaceB
  )
  await assert.rejects(
    exec(process.execPath, ['scripts/openpacket.mjs', 'call', 'get_workspace'], { env: badEnv }),
    /Invalid workspace ID/
  )
  assert.equal(
    JSON.parse((await cli('--workspace', workspaceB, 'call', 'get_workspace')).stdout).id,
    workspaceB
  )
  const input = join(dir, 'asset'),
    output = join(dir, 'download')
  await writeFile(input, 'asset')
  await cli('call', 'upload_asset', '--workspace', workspaceB, '--json', '{}', '--in', input, '--out', output)
  assert.equal(await readFile(output, 'utf8'), 'workspace-file')
  const pair = JSON.parse((await cli('pair', '--workspace', workspaceB)).stdout)
  assert.equal(new URL(pair.url).searchParams.get('workspace'), workspaceB)
  const watch = spawn(process.execPath, ['scripts/openpacket.mjs', 'watch', '--workspace', workspaceB], {
    env,
    stdio: ['ignore', 'pipe', 'pipe']
  })
  t.after(() => watch.kill('SIGKILL'))
  await once(watch.stdout, 'data')
  watch.kill('SIGINT')
  await once(watch, 'exit')
  for (const path of ['/api/files', '/api/files/' + fileId, '/api/pair'])
    assert.ok(
      seen.some((r) => r.path === path && r.workspace === workspaceB),
      path
    )
  assert.ok(seen.some((r) => r.path.startsWith('/api/events?') && r.workspace === workspaceB))
  const urlEnv = { ...env, OPENPACKET_URL: origin + '/?workspace=' + workspaceA }
  delete urlEnv.OPENPACKET_WORKSPACE
  assert.equal(
    JSON.parse(
      (await exec(process.execPath, ['scripts/openpacket.mjs', 'call', 'get_workspace'], { env: urlEnv })).stdout
    ).id,
    workspaceA
  )
  const conflictEnv = { ...urlEnv, OPENPACKET_WORKSPACE: workspaceB }
  await assert.rejects(
    exec(process.execPath, ['scripts/openpacket.mjs', 'call', 'get_workspace'], { env: conflictEnv }),
    /conflicts/
  )
  await assert.rejects(
    exec(process.execPath, ['scripts/openpacket.mjs', 'call', 'get_workspace', '--workspace', workspaceB], {
      env: urlEnv
    }),
    /conflicts/
  )
  await assert.rejects(
    cli('call', 'get_workspace', '--workspace', workspaceA, '--workspace', workspaceB),
    /Duplicate --workspace/
  )
  await assert.rejects(
    cli('call', 'get_workspace', '--workspace=' + workspaceA, '--workspace=' + workspaceA),
    /Duplicate --workspace/
  )
  await assert.rejects(
    exec(process.execPath, ['scripts/openpacket.mjs', 'call', 'get_workspace'], {
      env: { ...urlEnv, OPENPACKET_URL: origin + '/?workspace=' + workspaceA + '&workspace=' + workspaceB }
    }),
    /Duplicate workspace/
  )
  await assert.rejects(
    exec(process.execPath, ['scripts/openpacket.mjs', 'call', 'get_workspace'], {
      env: { ...urlEnv, OPENPACKET_URL: origin + '/?workspace=' }
    }),
    /Invalid workspace ID/
  )
  await assert.rejects(cli('call', 'get_workspace', '--workspace', 'bad'), /Invalid workspace ID/)
  await assert.rejects(cli('call', 'get_workspace', '--workspace', absent), /Unknown workspace/)
})

test('stdio MCP uses OPENPACKET_WORKSPACE for discovery, execution and resource subscription', async (t) => {
  const { origin, seen } = await fixture(t)
  const client = new Client({ name: 'workspace-test', version: '1' })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['scripts/mcp.mjs'],
    env: { ...process.env, OPENPACKET_URL: origin, OPENPACKET_WORKSPACE: workspaceA }
  })
  await client.connect(transport)
  t.after(() => client.close())
  assert.ok((await client.listTools()).tools.some((tool) => tool.name === 'get_workspace'))
  const result = await client.callTool({ name: 'get_workspace', arguments: {} })
  assert.equal(JSON.parse(result.content[0].text).id, workspaceA)
  assert.match(client.getInstructions(), new RegExp(workspaceA))
  const resource = `openpacket://workspaces/${workspaceA}/projects/project1`
  const skill = `openpacket://workspaces/${workspaceA}/skills`
  assert.deepEqual(
    (await client.listResources()).resources.map((r) => r.uri),
    [resource, skill]
  )
  assert.equal((await client.readResource({ uri: resource })).contents[0].uri, resource)
  await assert.rejects(
    client.readResource({ uri: `openpacket://workspaces/${workspaceB}/projects/project1` }),
    /Unknown resource or workspace/
  )
  await assert.rejects(
    client.subscribeResource({ uri: 'openpacket://projects/project1' }),
    /Unknown resource or workspace/
  )
  await client.subscribeResource({ uri: resource })
  assert.ok(seen.some((r) => r.path.startsWith('/api/events?') && r.workspace === workspaceA))
  await client.unsubscribeResource({ uri: resource })
  const namedSkillsProject = `openpacket://workspaces/${workspaceA}/projects/skills`
  await client.subscribeResource({ uri: namedSkillsProject })
  assert.ok(seen.some((r) => r.path.includes('id=skills') && r.workspace === workspaceA))
  await client.unsubscribeResource({ uri: namedSkillsProject })
  assert.ok(seen.some((r) => r.path.startsWith('/api/commands?') && r.workspace === workspaceA))
  assert.ok(seen.some((r) => r.path === '/api/execute' && r.workspace === workspaceA))
})

test('MCP resources and instructions use URL-selected and default workspaces', async (t) => {
  const { origin, seen } = await fixture(t)
  for (const [url, expected] of [
    [origin + '/?workspace=' + workspaceB, workspaceB],
    [origin, 'default']
  ]) {
    const env = { ...process.env, OPENPACKET_URL: url }
    delete env.OPENPACKET_WORKSPACE
    const client = new Client({ name: 'workspace-url-test', version: '1' })
    const transport = new StdioClientTransport({ command: process.execPath, args: ['scripts/mcp.mjs'], env })
    await client.connect(transport)
    try {
      assert.match(client.getInstructions(), new RegExp(expected))
      const base = `openpacket://workspaces/${expected}`
      assert.deepEqual(
        (await client.listResources()).resources.map((r) => r.uri),
        [
          base + '/projects/project1',
          base + '/skills',
          ...(expected === 'default' ? ['openpacket://workspace'] : [])
        ]
      )
      assert.equal((await client.readResource({ uri: base + '/skills' })).contents[0].uri, base + '/skills')
      await client.subscribeResource({ uri: base + '/skills' })
      await client.unsubscribeResource({ uri: base + '/skills' })
      assert.ok(seen.some((r) => r.workspace === expected && r.path === '/api/skills/events'))
    } finally {
      await client.close()
    }
  }
})

test('clients reject mismatched workspace response headers before using the result', async (t) => {
  const { origin, setResponseWorkspace } = await fixture(t)
  setResponseWorkspace(workspaceB)
  const env = { ...process.env, OPENPACKET_URL: origin, OPENPACKET_WORKSPACE: workspaceA }
  await assert.rejects(
    exec(process.execPath, ['scripts/openpacket.mjs', 'call', 'get_workspace'], { env }),
    /different workspace/
  )
  const client = new Client({ name: 'workspace-mismatch', version: '1' })
  const transport = new StdioClientTransport({ command: process.execPath, args: ['scripts/mcp.mjs'], env })
  await client.connect(transport)
  try {
    await assert.rejects(client.listTools(), /different workspace/)
    setResponseWorkspace(null)
    await assert.rejects(client.listTools(), /Missing workspace header/)
  } finally {
    await client.close()
  }
})
