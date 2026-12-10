import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { chromium } from 'playwright'
import { descriptors, tools } from '../src/lib/tools.ts'
import { resultSchema } from '../src/lib/commands/results.ts'
import { start } from './gateway-session.mjs'
import { scenario } from './workspace-scenario.mjs'

const catalog = (mode) => descriptors(mode, 'management')
const names = Object.keys(tools).sort()
const transports = {
  async api(t, { origin, env }, id, mode) {
    const headers = { authorization: 'Bearer ' + env.OPENPACKET_ADMIN_TOKEN, 'X-OpenPacket-Workspace': id }
    assert.deepEqual(
      (await (await fetch(origin + '/api/commands?mode=' + mode, { headers })).json()).tools,
      catalog(mode)
    )
    return async (name, args) => {
      const response = await fetch(origin + '/api/execute', {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ name, args })
      })
      assert.equal(response.headers.get('X-OpenPacket-Workspace'), id)
      const result = await response.json()
      if (!result.ok) throw Error(JSON.stringify(result.error))
      return result.data
    }
  },
  async mcp(t, { env }, id, mode) {
    const client = new Client({ name: 'workspace-audit', version: 'dev' })
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ['scripts/mcp.mjs'],
        env: { ...env, OPENPACKET_WORKSPACE: id, OPENPACKET_MCP_MODE: mode }
      })
    )
    t.after(() => client.close())
    assert.deepEqual((await client.listTools()).tools, catalog(mode))
    return async (name, args) => {
      const result = await client.callTool({ name, arguments: args })
      if (result.isError) throw Error(result.content[0].text)
      assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent.data)
      return result.structuredContent.data
    }
  },
  async webmcp(t, { origin, env }, id, mode) {
    const browser = await chromium.launch({
      channel: existsSync(chromium.executablePath()) ? 'chromium' : 'chrome',
      args: ['--enable-features=WebMCP,WebMCPTesting']
    })
    t.after(() => browser.close())
    const page = await browser.newPage()
    await page.addInitScript(() => {
      if (document.modelContext?.getTools && document.modelContext.executeTool) return
      // Keep the same command scenario runnable on Chromium builds without the testing API.
      window.usingRegistrationStub = true
      const registered = new Map()
      Object.defineProperty(document, 'modelContext', {
        value: {
          registerTool(tool, options) {
            registered.set(tool.name, tool)
            options?.signal?.addEventListener('abort', () => registered.delete(tool.name))
          },
          getTools: () => [...registered.values()],
          executeTool: (tool, input) => tool.execute(input, {})
        }
      })
    })
    const pair = await fetch(origin + '/api/pair?workspace=' + id, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + env.OPENPACKET_ADMIN_TOKEN, 'content-type': 'application/json' },
      body: '{}'
    })
    const { ticket } = await pair.json()
    assert.ok(ticket)
    await page.goto(origin + '/?workspace=' + id + '&tools=' + mode + '#openpacket-pair=' + ticket)
    await page.waitForFunction(
      async (name) => (await document.modelContext.getTools()).some((tool) => tool.name === name),
      mode === 'direct' ? 'list_workspaces' : 'change_portfolio',
      { timeout: 15000 }
    )
    const stub = await page.evaluate(() => !!window.usingRegistrationStub)
    t.diagnostic(browser.version() + (stub ? ' registration stub' : ' native WebMCP'))
    assert.deepEqual(
      await page.evaluate(async () =>
        (await document.modelContext.getTools()).map((tool) => tool.name).sort()
      ),
      catalog(mode)
        .map((t) => t.name)
        .sort()
    )
    return async (name, args) => {
      const result = await page.evaluate(
        async ([key, input]) => {
          const context = document.modelContext
          const tool = (await context.getTools()).find((tool) => tool.name === key)
          const raw = await context.executeTool(tool, input)
          return typeof raw === 'string' ? JSON.parse(raw) : raw
        },
        [name, args]
      )
      if (result?.ok === false) throw Error(JSON.stringify(result.error))
      return result
    }
  },
  async cli(t, { env }, id) {
    const cli = async (...args) => {
      try {
        const { stdout } = await promisify(execFile)(
          process.execPath,
          ['scripts/openpacket.mjs', ...args, '--workspace', id],
          {
            env,
            maxBuffer: 4_000_000
          }
        )
        return JSON.parse(stdout)
      } catch (error) {
        throw Error(error.stderr || error.message)
      }
    }
    assert.deepEqual(
      (await cli('list')).commands.map((c) => c.name),
      names
    )
    return (name, args) => cli('call', name, '--json', JSON.stringify(args))
  }
}

test('workspace transport matrix', async (t) => {
  const server = await start(t)
  const folder = join(server.dir, 'import')
  await mkdir(folder)
  await writeFile(join(folder, 'slide.html'), '<h1>Imported</h1>')
  const foreign = await server.call('create_project', { title: 'Private sentinel' })
  for (const mode of ['direct', 'compact']) {
    for (const [transport, connect] of Object.entries(transports)) {
      const label = transport + ' ' + mode
      await t.test(label, async (t) => {
        const { id } = await server.call('create_workspace', { name: 'Audit ' + label }, 200, true)
        const execute = await connect(t, server, id, mode)
        const invoke =
          mode === 'direct'
            ? execute
            : (name, args) =>
                execute(tools[name].mutate ? 'change_portfolio' : 'read_portfolio', { name, args })
        if (mode === 'compact') {
          const { commands } = await execute('find_commands', { limit: 100 })
          assert.deepEqual(
            commands.map((c) => c.name),
            names
          )
          assert.equal((await execute('describe_command', { name: 'get_workspace' })).name, 'get_workspace')
        }
        const seen = new Set()
        async function run(name, args = {}) {
          try {
            const result = await invoke(name, args)
            const parsed = resultSchema(name).safeParse(result)
            if (!parsed.success) throw Error(parsed.error.message.slice(0, 500))
            seen.add(name)
            return result
          } catch (error) {
            throw Error(
              label + '/' + name + ' after ' + seen.size + ' commands: ' + error.message.slice(0, 500)
            )
          }
        }
        await assert.rejects(
          invoke('get_project', { projectId: foreign.id }),
          /not.found|unknown|missing|존재하지|찾을 수|찾지 못/i
        )
        await scenario(run, id, label, folder)
        assert.deepEqual([...seen].sort(), names)
        assert.deepEqual(
          (await server.call('list_projects')).map((p) => p.id),
          [foreign.id]
        )
      })
    }
  }
})
