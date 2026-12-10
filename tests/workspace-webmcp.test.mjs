import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { workspaceUrl } from '../src/lib/workspace-url.ts'
import { isCommand } from './commands.mjs'
import { openEditor } from './editor-session.mjs'

async function installWebMcp(context) {
  await context.addInitScript(() => {
    window.registered = {}
    window.documentId = crypto.randomUUID()
    window.copiedSession = sessionStorage.getItem('openpacket.tab') !== null
    Object.defineProperty(Document.prototype, 'modelContext', {
      configurable: true,
      value: {
        registerTool(tool, { signal }) {
          window.registered[tool.name] = tool
          signal.addEventListener('abort', () => delete window.registered[tool.name], { once: true })
        }
      }
    })
  })
}

test('default workspace URLs remove a stale workspace query', () => {
  const id = randomUUID()
  const path = `/api/thumb/1?projectId=artboard&workspace=${id}#somewhere`
  assert.equal(workspaceUrl(path, 'default'), '/api/thumb/1?projectId=artboard#somewhere')
  assert.equal(workspaceUrl('/?tools=compact', id), `/?tools=compact&workspace=${id}`)
})

test(
  'compact WebMCP binds editor context and command responses to the current document workspace',
  { timeout: 60000 },
  async (t) => {
    const { page, origin, call } = await openEditor(t)
    const studio = await call('create_workspace', { name: 'Studio' })
    const project = await call('create_project', { title: 'WebMCP scope' })
    await installWebMcp(page.context())
    const presence = page.waitForResponse(
      (response) =>
        response.ok() &&
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === '/api/events'
    )
    await page.goto(`${origin}/p/${project.id}?tools=compact`)
    const tabId = (await presence).request().postDataJSON().tabId
    await page.waitForFunction(() => !!window.registered.read_portfolio)
    const read = (name, args, tab = page) =>
      tab.evaluate(({ name, args }) => window.registered.read_portfolio.execute({ name, args }), {
        name,
        args
      })
    const toolRequest = page.waitForRequest((request) => isCommand(request, 'read_portfolio'))
    const context = await read('get_editor_context', { tabId: randomUUID() })
    const scoped = await toolRequest
    assert.equal(scoped.headers()['x-openpacket-workspace'], 'default')
    assert.equal(scoped.postDataJSON().args.args.tabId, tabId)
    assert.equal(context.editors[0].tabId, tabId)
    assert.equal(context.projectId, project.id)
    for (const value of [null, []]) {
      const invalid = await read('get_editor_context', value)
      assert.equal(invalid.ok, false)
      assert.equal(invalid.error.code, 'invalid_request')
    }

    const executePath = '**/api/execute*'
    await page.route(executePath, (route) => {
      if (!isCommand(route.request(), 'read_portfolio')) return route.continue()
      return route.fulfill({ headers: { 'X-OpenPacket-Workspace': studio.id }, json: { ok: true, data: studio } })
    })
    const mismatch = await read('get_workspace')
    assert.equal(mismatch.ok, false)
    assert.equal(mismatch.error.code, 'workspace_mismatch')
    await page.unroute(executePath)
    assert.equal((await read('get_workspace')).id, 'default')

    const oldDocument = await page.evaluate(() => window.documentId)
    const studioUrl = workspaceUrl('/?tools=compact', studio.id)
    // A same-origin link would otherwise be handled by SvelteKit in the existing document.
    await page.evaluate((href) => {
      const link = document.createElement('a')
      link.href = href
      link.textContent = 'Go to Studio'
      document.body.appendChild(link)
    }, studioUrl)
    await page.getByRole('link', { name: 'Go to Studio' }).click()
    await page.waitForURL(origin + studioUrl)
    await page.waitForFunction(
      (oldId) => window.documentId !== oldId && !!window.registered.read_portfolio,
      oldDocument
    )
    const blocked = await read('get_workspace')
    assert.equal(blocked.error.code, 'conversation_workspace_mismatch')
    const fresh = await page.context().newPage()
    await fresh.goto(origin + studioUrl)
    await fresh.waitForFunction(() => !!window.registered.read_portfolio)
    const studioRequest = fresh.waitForRequest((request) => isCommand(request, 'read_portfolio'))
    assert.equal((await read('get_workspace', undefined, fresh)).id, studio.id)
    const request = await studioRequest
    assert.equal(request.headers()['x-openpacket-workspace'], studio.id)
    assert.equal(new URL(request.url()).searchParams.get('workspace'), studio.id)

    const ambiguousUrl = studioUrl + '&workspace=default'
    const invalidPage = page.waitForResponse(
      (response) => response.request().isNavigationRequest() && response.url() === origin + ambiguousUrl
    )
    await page.evaluate((href) => {
      const link = document.createElement('a')
      link.href = href
      link.textContent = 'Open workspace'
      document.body.appendChild(link)
    }, ambiguousUrl)
    await page.getByRole('link', { name: 'Open workspace', exact: true }).click()
    const rejected = await invalidPage
    assert.equal(rejected.status(), 404)
    assert.equal((await rejected.json()).error.code, 'unknown_workspace')
  }
)

test(
  'a paired WebMCP session survives reload and stays in its original tab',
  { timeout: 60000 },
  async (t) => {
    const { page, origin } = await openEditor(t)
    const context = page.context()
    await installWebMcp(context)
    const ticket = 'a'.repeat(64)
    const session = 'f'.repeat(64)
    await context.route('**/api/pair', (route) => {
      assert.deepEqual(route.request().postDataJSON(), { ticket })
      return route.fulfill({
        headers: { 'X-OpenPacket-Workspace': 'default' },
        json: { session, expires: Date.now() + 60000 }
      })
    })
    await context.route('**/api/execute', async (route) => {
      if (!isCommand(route.request(), 'get_workspace')) return route.continue()
      const auth = await route.request().headerValue('authorization')
      return route.fulfill({
        headers: { 'X-OpenPacket-Workspace': 'default' },
        json: { ok: true, data: { paired: auth === 'Tab ' + session } }
      })
    })
    // The catalog remains real. Only its credentials and the proof call are simulated.
    await context.route('**/api/commands?mode=direct', async (route) => {
      const headers = await route.request().allHeaders()
      delete headers.authorization
      return route.continue({ headers })
    })
    await page.goto(origin + '/#openpacket-pair=' + ticket)
    await page.waitForFunction(() => !location.hash && !!window.registered.get_workspace)
    const proof = (tab) => tab.evaluate(() => window.registered.get_workspace.execute({}))
    assert.deepEqual(await proof(page), { paired: true })
    const opening = page.waitForEvent('popup')
    await page.evaluate(() => {
      window.open('/?newTab=1', '_blank')
    })
    const popup = await opening
    await popup.waitForFunction(() => !!window.registered.get_workspace, undefined, { timeout: 10000 })
    assert.equal(await popup.evaluate(() => window.copiedSession), true)
    assert.deepEqual(await proof(popup), { paired: false })
    assert.deepEqual(await proof(page), { paired: true })
  }
)
