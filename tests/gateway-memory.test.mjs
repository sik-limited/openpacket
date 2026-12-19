import { start } from './gateway-session.mjs'
import { createHash } from 'node:crypto'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join } from 'node:path'
import { readFile, access } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { descriptors, tools } from '../src/lib/tools.ts'

test('catalog, compact MCP, CLI and API share policy, edits, receipts and conflicts', async (t) => {
  const { call, origin, env } = await start(t)
  const direct = descriptors().map((x) => x.name)
  const listing = await call('find_commands', { query: 'patch_page' })
  assert.deepEqual(Object.keys(listing.commands[0]).sort(), ['description', 'mutate', 'name'])
  assert.ok(!direct.includes('get_project_revision') && !direct.includes('cancel_file_upload'))
  const detail = await call('describe_command', { name: 'get_editor_context' })
  assert.equal(detail.capabilities.mutation, false)
  assert.equal('pages' in detail.resultSchema.properties, false)
  assert.equal('order' in detail.resultSchema.properties, false)
  assert.deepEqual(
    (await call('find_commands', { limit: 100 })).commands.map((x) => x.name),
    direct
  )
  assert.equal((await call('find_commands', { limit: 100 }, 200, true)).total, Object.keys(tools).length)
  assert.equal((await fetch(origin + '/api/commands/set_authoring_skill')).status, 404)
  assert.equal(
    (
      await fetch(origin + '/api/commands/patch_page', {
        headers: { authorization: 'Bearer ' + env.OPENPACKET_EDITOR_TOKEN }
      })
    ).status,
    200
  )
  assert.equal(
    (await fetch(origin + '/api/commands', { headers: { authorization: 'Bearer wrong' } })).status,
    403
  )
  assert.equal(
    (await call('read_portfolio', { name: 'create_project', args: { title: 'deny' } }, 400)).code,
    'invalid_request'
  )
  await call('change_portfolio', { name: 'set_authoring_skill', args: {} }, 404)
  await call('change_portfolio', { name: 'set_skill_scope', args: {} }, 403)
  await call('change_portfolio', { name: 'change_portfolio', args: {} }, 404)
  await call('__proto__', {}, 404)
  const p = await call('create_project', { title: 'cover' }, 200, false, 'create')
  assert.deepEqual(await call('create_project', { title: 'cover' }, 200, false, 'create'), p)
  const client = new Client({ name: 'gateway-test', version: '1' })
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ['scripts/mcp.mjs'],
      env: {
        PATH: process.env.PATH,
        OPENPACKET_URL: origin,
        OPENPACKET_MCP_MODE: 'compact',
        OPENPACKET_EDITOR_TOKEN: env.OPENPACKET_EDITOR_TOKEN
      }
    })
  )
  t.after(() => client.close())
  assert.deepEqual(
    (await client.listTools()).tools.map((x) => x.name),
    descriptors('compact').map((x) => x.name)
  )
  const projectId = p.id,
    pageId = p.order[0],
    args = { projectId, pageId, expectedRevision: 1, title: 'changed' }
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ['scripts/openpacket.mjs', 'call', 'patch_page', '--json', JSON.stringify(args), '--request-id', 'edit-1'],
    { env: { ...env, OPENPACKET_ADMIN_TOKEN: '' } }
  )
  const edited = JSON.parse(stdout)
  assert.equal(edited.revision, 2)
  assert.deepEqual(await call('patch_page', args, 200, false, 'edit-1'), edited)
  await call('patch_page', { ...args, title: 'other' }, 409, false, 'edit-1')
  const stale = await client.callTool({ name: 'change_portfolio', arguments: { name: 'patch_page', args } })
  assert.equal(stale.isError, true)
  assert.equal(JSON.parse(stale.content[0].text).code, 'conflict')
  const result = await client.callTool({
    name: 'read_portfolio',
    arguments: { name: 'get_page', args: { projectId, pageId } }
  })
  assert.equal(result.structuredContent.data.title, 'changed')
  assert.equal((await call('history', { projectId })).length, 2)
  assert.equal((await call('undo', { projectId, expectedRevision: 2 })).pages[0].title, 'cover')
})

test('relations, source quotes and disclosure are scoped to the current project revision', async (t) => {
  const { call } = await start(t)
  let p = await call('create_project', { title: 'Example' })
  const projectId = p.id
  const edit = async (name, args, admin = false) =>
    (p = await call(name, { projectId, expectedRevision: p.revision, ...args }, 200, admin))
  await edit('add_page', { title: 'Alpha', html: '<p>Latency 20%</p>', notes: 'secret-ORCHID' })
  await edit('add_page', { title: 'Beta', html: '<p>Uptime 99%</p>' })
  const [hidden, a, b] = p.pages
  for (const [i, page] of [a, b].entries()) {
    await edit('set_page_visibility', { pageId: page.id, visibility: 'public' })
    const source = { kind: 'page', version: String(page.version), pageId: page.id, start: 0, end: 6 }
    await edit(
      'save_page_evidence',
      {
        pageId: page.id,
        items: [
          {
            id: 'outcome' + i,
            claim: i ? 'Availability' : 'Zephyr',
            kind: 'outcome',
            visibility: 'public',
            source,
            outcome: { caseId: 'shared', metric: 'value', unit: '%', value: i ? 99 : 20 }
          },
          { id: 'internal' + i, claim: 'private-DAHLIA', kind: 'role', visibility: 'internal', source }
        ]
      },
      true
    )
  }
  await edit('set_page_dependencies', { pageId: a.id, requires: [], companions: [hidden.id] })
  const query = { projectId, query: 'Zephyr', semantic: false }
  const result = await call('search_memory', query)
  assert.deepEqual(
    result.hits.map((h) => h.id),
    [a.id, b.id]
  )
  assert.equal(result.hits[0].citations[0].quote, 'Latenc')
  assert.equal(result.hits[0].version, a.version)
  assert.equal(result.hits[1].relatedBy.via, 'case')
  assert.equal(result.hits[1].citations.length, 0)
  const context = await call('get_page_context', { projectId, pageId: a.id })
  assert.deepEqual(context.related, [{ pageId: b.id, via: 'case' }])
  assert.doesNotMatch(JSON.stringify(context), /ORCHID|DAHLIA/)
  assert.deepEqual((await call('search_memory', { ...query, query: 'ORCHID' })).hits, [])
  assert.doesNotMatch(JSON.stringify(await call('match_job', { projectId, job: 'ORCHID' })), /secret-ORCHID/)
  assert.doesNotMatch(
    JSON.stringify(await call('search_memory', { projectId, query: 'DAHLIA', scope: 'editor' })),
    /private-DAHLIA/
  )
  assert.deepEqual(
    (await call('search_memory', { ...query, includeRelated: false })).hits.map((h) => h.id),
    [a.id]
  )
  await edit('set_page_archived', { pageId: b.id, archived: true })
  assert.deepEqual((await call('get_page_context', { projectId, pageId: a.id })).related, [])
  await edit('patch_page', { pageId: a.id, title: 'new' })
  assert.deepEqual((await call('get_page_context', { projectId, pageId: a.id })).citations, [])
  await edit('undo', {})
  assert.equal((await call('get_page_context', { projectId, pageId: a.id })).citations.length, 1)
  await edit('set_page_visibility', { pageId: a.id, visibility: 'internal' })
  assert.deepEqual((await call('search_memory', query)).hits, [])
})

test('file handoff, backup restore and cross-project copy need no extra editor calls', async (t) => {
  const { call, origin, env, dir } = await start(t)
  const source = await call('create_project', { title: 'original' })
  const target = await call('create_project', { title: 'destination' })
  const common = { sourceProjectId: source.id, sourceRevision: 1, pageIds: source.order }
  const preview = await call('preview_copy_pages', {
    ...common,
    targetProjectId: target.id,
    targetRevision: 1
  })
  assert.ok(preview.valid)
  const copied = await call('copy_pages', {
    ...common,
    projectId: target.id,
    expectedRevision: 1,
    token: preview.token
  })
  assert.equal(copied.pages.length, 2)
  const projectId = target.id
  await call('create_backup', { projectId }, 403)
  const backup = await call('create_backup', { projectId }, 200, true)
  assert.equal((await fetch(origin + backup.download)).status, 404)
  const file = join(dir, 'backup.json')
  await promisify(execFile)(
    process.execPath,
    ['scripts/openpacket.mjs', 'download', backup.fileId, '--out', file],
    { env }
  )
  assert.equal((await readFile(file)).length, backup.size)
  const restored = await promisify(execFile)(
    process.execPath,
    ['scripts/openpacket.mjs', 'call', 'restore_backup', '--in', file],
    { env }
  )
  const restoredId = JSON.parse(restored.stdout).projectId
  assert.notEqual(restoredId, projectId)
  assert.equal((await call('get_project', { projectId: restoredId })).pages.length, 2)
})

test('persistent vectors skip unchanged text and discard private or obsolete results during inference', async (t) => {
  const { call, dir } = await start(t, true)
  const p = await call('create_project', { title: 'Solar' })
  const projectId = p.id,
    pageId = p.order[0]
  await call('set_page_visibility', { projectId, pageId, expectedRevision: 1, visibility: 'public' })
  const search = (query) => call('search_memory', { projectId, query })
  assert.equal((await search('solar')).engine, 'local-embedding')
  const before = (await readFile(join(dir, 'inputs'), 'utf8')).trim().split('\n').length
  await search('solar')
  assert.equal((await readFile(join(dir, 'inputs'), 'utf8')).trim().split('\n').length, before + 1)
  const pending = search('delay-query')
  for (let i = 0; i < 100; i++) {
    if (
      await access(join(dir, 'started')).then(
        () => true,
        () => false
      )
    )
      break
    await sleep(20)
  }
  await call('set_page_visibility', { projectId, pageId, expectedRevision: 2, visibility: 'internal' })
  const result = await pending
  assert.equal(result.fallbackReason, 'source_changed')
  assert.equal(result.revision, 3)
  assert.deepEqual(result.hits, [])
})

test('one-use WebMCP pairing enables management only in the paired tab', async (t) => {
  const { env, origin } = await start(t)
  const { chromium } = await import('playwright')
  const { existsSync } = await import('node:fs')
  const browser = await chromium.launch({
    channel: existsSync(chromium.executablePath()) ? 'chromium' : 'chrome'
  })
  t.after(() => browser.close())
  const { stdout } = await promisify(execFile)(process.execPath, ['scripts/openpacket.mjs', 'pair'], { env })
  const { url } = JSON.parse(stdout)
  assert.ok(url.startsWith(origin + '/#openpacket-pair='))
  assert.ok(!url.includes(env.OPENPACKET_ADMIN_TOKEN))
  const page = await browser.newPage()
  await page.addInitScript(() => {
    window.paired = {}
    Object.defineProperty(document, 'modelContext', {
      value: {
        registerTool(tool, { signal }) {
          window.paired[tool.name] = tool
          signal.addEventListener('abort', () => delete window.paired[tool.name])
        }
      }
    })
  })
  await page.goto(url)
  await page.waitForFunction(() => !!window.paired.list_skill_files, null, { timeout: 6000 })
  assert.ok(!page.url().includes('openpacket-pair'))
  const catalog = await (
    await fetch(origin + '/api/commands?mode=direct', {
      headers: { authorization: 'Bearer ' + env.OPENPACKET_ADMIN_TOKEN }
    })
  ).json()
  const names = catalog.tools.map((tool) => tool.name)
  assert.deepEqual(names, Object.keys(tools).sort())
  assert.deepEqual(await page.evaluate(() => Object.keys(window.paired).sort()), names)
  const cli = async (...args) =>
    JSON.parse((await promisify(execFile)(process.execPath, ['scripts/openpacket.mjs', ...args], { env })).stdout)
  assert.deepEqual(
    (await cli('list')).commands.map((command) => command.name),
    names
  )
  const client = new Client({ name: 'direct-parity', version: 'dev' })
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ['scripts/mcp.mjs'],
      env: { PATH: process.env.PATH, OPENPACKET_URL: origin, OPENPACKET_ADMIN_TOKEN: env.OPENPACKET_ADMIN_TOKEN }
    })
  )
  t.after(() => client.close())
  assert.deepEqual(
    (await client.listTools()).tools.map((tool) => tool.name),
    names
  )
  const args = { title: 'four clients', _options: { requestId: 'create-once', fields: ['id', 'revision'] } }
  const created = await page.evaluate((input) => window.paired.create_project.execute(input), args)
  assert.equal(created.revision, 1)
  assert.deepEqual(Object.keys(created).sort(), ['id', 'revision'])
  const fromMcp = await client.callTool({ name: 'create_project', arguments: args })
  assert.deepEqual(fromMcp.structuredContent.data, created)
  assert.deepEqual(
    await cli(
      'call',
      'create_project',
      '--json',
      JSON.stringify({ title: args.title }),
      '--request-id',
      'create-once',
      '--fields',
      'id,revision'
    ),
    created
  )
  const projects = await (
    await fetch(origin + '/api/execute', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + env.OPENPACKET_ADMIN_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'list_projects', fields: ['id', 'revision'] })
    })
  ).json()
  assert.deepEqual(projects.data, [created])
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a6cAAAAASUVORK5CYII=',
    'base64'
  )
  const sha256 = createHash('sha256').update(image).digest('hex')
  const stdio = async (name, args) => {
    const response = await client.callTool({ name, arguments: args })
    assert.ok(!response.isError, response.content[0].text)
    return response.structuredContent.data
  }
  const web = (name, args) =>
    page.evaluate(({ name, args }) => window.paired[name].execute(args), { name, args })
  const projectId = created.id
  const sized = await stdio('set_page_size', {
    projectId,
    expectedRevision: created.revision,
    pageSize: 'full-hd'
  })
  const pageId = sized.order[0]
  const pageRead = await web('get_page', { projectId, pageId })
  assert.deepEqual(pageRead.pageSize, { unit: 'px', width: 1920, height: 1080 })
  const changed = await web('get_editor_context', { projectId, sinceRevision: created.revision })
  assert.deepEqual(changed.changes.changedPageIds, [pageId])
  const paper = await cli(
    'call',
    'set_page_size',
    '--json',
    JSON.stringify({
      projectId,
      expectedRevision: sized.revision,
      pageIds: [pageId],
      pageSize: 'a3'
    })
  )
  const presented = await stdio('get_presentation_page', { projectId, pageId, revision: paper.revision })
  assert.deepEqual(presented.pageSize, { unit: 'mm', width: 297, height: 420 })
  const reset = await web('set_page_size', {
    projectId,
    expectedRevision: paper.revision,
    pageIds: [pageId],
    pageSize: null
  })
  assert.equal(reset.pages[0].pageSize, undefined)
  assert.deepEqual(reset.pageSize, sized.pageSize)
  for (const invoke of [stdio, web]) {
    const { fileId } = await invoke('begin_file_upload', { size: image.length, sha256 })
    await invoke('append_file_chunk', { fileId, offset: 0, base64: image.toString('base64') })
    await invoke('finish_file_upload', { fileId })
    const asset = await invoke('upload_asset', { projectId: created.id, fileId, name: 'pixel.png' })
    const download = await invoke('get_asset', { projectId: created.id, hash: asset.hash })
    const result = await invoke('read_file_chunk', { fileId: download.fileId, offset: 0 })
    assert.equal(result.sha256, sha256)
    assert.deepEqual(Buffer.from(result.base64, 'base64'), image)
    await invoke('release_file', { fileId: download.fileId })
  }
  assert.ok(Array.isArray((await page.evaluate(() => window.paired.list_skill_files.execute({}))).skills))
  const replay = await fetch(origin + '/api/pair', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ticket: url.split('=')[1] })
  })
  assert.equal(replay.status, 403)
  await page.goto(origin + '/?tools=compact')
  await page.waitForFunction(() => !!window.paired.find_commands)
  assert.deepEqual(
    (await page.evaluate(() => Object.keys(window.paired))).sort(),
    descriptors('compact')
      .map((t) => t.name)
      .sort()
  )
  const result = await page.evaluate(() => window.paired.read_portfolio.execute({ name: 'list_skill_files' }))
  assert.ok(Array.isArray(result.skills))
  await page.goto(origin + '/skills')
  await page.waitForFunction(() => !!window.paired.get_skill_file, null, { timeout: 6000 })
  assert.deepEqual(await page.evaluate(() => Object.keys(window.paired).sort()), names)
})

test('gateway exports stay downloadable regardless of visibility, and preserve submission proof', async (t) => {
  const { call, origin, env } = await start(t)
  const p = await call('create_project', { title: 'Report' })
  const projectId = p.id,
    pageId = p.order[0]
  await call('set_page_visibility', { projectId, pageId, expectedRevision: 1, visibility: 'public' })
  const artifact = await call('export_portfolio', { projectId, revision: 2, format: 'png' })
  assert.equal(artifact.base64, undefined)
  assert.equal(
    (
      await fetch(origin + artifact.download, {
        headers: { authorization: 'Bearer ' + env.OPENPACKET_EDITOR_TOKEN }
      })
    ).status,
    200
  )
  const saved = await call(
    'save_submission',
    { projectId, fileId: artifact.fileId, company: 'Company', role: 'Engineer', posting: '' },
    200,
    true,
    'submit-once'
  )
  assert.deepEqual(
    await call(
      'save_submission',
      { projectId, fileId: artifact.fileId, company: 'Company', role: 'Engineer', posting: '' },
      200,
      true,
      'submit-once'
    ),
    saved
  )
  assert.equal((await call('list_submissions', { projectId }, 200, true)).length, 1)
  await call(
    'create_sequence_from_submission',
    {
      projectId,
      expectedRevision: 2,
      submissionId: saved.id,
      name: 'private copy'
    },
    403
  )
  assert.equal(artifact.sha256, saved.sha256)
  await call('set_page_visibility', { projectId, pageId, expectedRevision: 2, visibility: 'internal' })
  assert.equal(
    (
      await fetch(origin + artifact.download, {
        headers: { authorization: 'Bearer ' + env.OPENPACKET_EDITOR_TOKEN }
      })
    ).status,
    200
  )
  assert.deepEqual(
    await call(
      'save_submission',
      { projectId, fileId: artifact.fileId, company: 'Company', role: 'Engineer', posting: '' },
      200,
      true,
      'submit-once'
    ),
    saved
  )
  await call('export_portfolio', { projectId, revision: 3, format: 'png' })
})

test('memory composes two current source ranges on one page and drops both after a source edit', async (t) => {
  const { call } = await start(t)
  let project = await call('create_project', { title: '결제 사례' })
  const projectId = project.id
  const edit = async (name, args, management = false) =>
    (project = await call(name, { projectId, expectedRevision: project.revision, ...args }, 200, management))
  const quotes = ['구현 역할은 결제 화면 개발이다.', '전환율 수치는 12%다.']
  const text = quotes.join(' / ')
  await edit('add_page', { title: '결제 분석', html: '<p>' + text + '</p>' })
  const { id: pageId, version } = project.pages.at(-1)
  await edit('set_page_visibility', { pageId, visibility: 'public' })
  await edit(
    'save_page_evidence',
    {
      pageId,
      items: quotes.map((quote, index) => ({
        id: index ? 'conversion' : 'role',
        kind: index ? 'outcome' : 'role',
        claim: index ? '성과 기록' : '담당 업무',
        visibility: 'public',
        source: {
          kind: 'page',
          version: String(version),
          pageId,
          start: text.indexOf(quote),
          end: text.indexOf(quote) + quote.length
        }
      }))
    },
    true
  )
  const query = {
    projectId,
    query: '결제',
    facets: ['구현 역할', '전환율 수치'],
    semantic: false,
    limit: 1,
    citationLimit: 2
  }
  const composed = await call('search_memory', query)
  assert.equal(composed.revision, project.revision)
  assert.equal(composed.hits.length, 1)
  assert.deepEqual(composed.hits[0].citations.map(({ quote }) => quote).sort(), quotes.toSorted())
  assert.deepEqual(
    composed.coverage.map(({ citationIds }) => citationIds),
    [['role'], ['conversion']]
  )
  assert.equal(composed.assessment.status, 'grounded_matches')

  await edit('patch_page', {
    pageId,
    operations: [{ op: 'set_text', selector: 'p', text: '결제 분석 및 구현 역할 수정' }]
  })
  const updated = await call('search_memory', query)
  assert.equal(updated.revision, project.revision)
  assert.equal(updated.hits[0].version, project.pages.at(-1).version)
  assert.deepEqual(updated.hits[0].citations, [])
  assert.deepEqual(
    updated.coverage.map(({ citationIds }) => citationIds),
    [[], []]
  )
  assert.equal(updated.assessment.status, 'insufficient_evidence')
})

test('public access, project restrictions and discovery enforce the same permission boundary', async (t) => {
  const { call, origin, env } = await start(t, false, { OPENPACKET_EDITOR_PROJECTS: 'permitted' })
  const project = await call('create_project', { title: 'restricted' }, 200, true)
  const projectId = project.id
  assert.deepEqual(await call('list_projects'), [])
  assert.ok(!(await call('find_commands', { limit: 100 })).commands.some((x) => x.name === 'create_project'))
  await call('create_project', { title: 'forbidden' }, 403)
  await call('get_project', { projectId }, 403)
  await call(
    'read_portfolio',
    {
      name: 'preview_copy_pages',
      args: {
        sourceProjectId: projectId,
        sourceRevision: 1,
        targetProjectId: 'permitted',
        targetRevision: 1,
        pageIds: project.order
      }
    },
    403
  )
  const editor = { authorization: 'Bearer ' + env.OPENPACKET_EDITOR_TOKEN }
  assert.equal((await fetch(origin + '/api/commands/create_project', { headers: editor })).status, 403)
  assert.equal(
    (
      await fetch(
        origin + '/api/thumb/' + project.pages[0].version + '?projectId=' + projectId + '&revision=1',
        { headers: editor }
      )
    ).status,
    403
  )
  assert.equal((await fetch(origin + '/p/' + projectId)).status, 403)
  const publicTools = await (await fetch(origin + '/api/commands?mode=direct')).json()
  assert.deepEqual(
    publicTools.tools.map((t) => t.name),
    descriptors('direct', 'public').map((t) => t.name)
  )
  const search = publicTools.tools.find((tool) => tool.name === 'search_memory')
  assert.equal(search.inputSchema.properties.scope.const, 'public')
  const denied = await fetch(origin + '/api/execute', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'read_portfolio',
      args: { name: 'search_memory', args: { projectId: 'permitted', query: 'hidden', scope: 'editor' } }
    })
  })
  assert.equal(denied.status, 403)
})

test('dry runs roll back writes and receipts, projected replies and retries preserve one edit', async (t) => {
  const { call, env } = await start(t)
  const p = await call('create_project', { title: 'before' })
  const args = { projectId: p.id, expectedRevision: p.revision, pageId: p.order[0], title: 'after' }
  const cli = async (...extra) => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [
        'scripts/openpacket.mjs',
        'call',
        'patch_page',
        '--json',
        JSON.stringify(args),
        '--request-id',
        'one',
        ...extra
      ],
      { env: { ...env, OPENPACKET_ADMIN_TOKEN: '' } }
    )
    return JSON.parse(stdout)
  }
  const preview = await cli('--dry-run')
  assert.deepEqual(preview.changedPageIds, p.order)
  assert.equal((await call('get_project', { projectId: p.id })).revision, p.revision)
  assert.deepEqual(await cli('--fields', 'id,revision'), { id: p.id, revision: 2 })
  const replay = await call('change_portfolio', {
    name: 'patch_page',
    args,
    requestId: 'one',
    fields: ['revision']
  })
  assert.deepEqual(replay, { revision: 2 })
  assert.equal((await call('history', { projectId: p.id })).length, 2)
  const conflict = await call('patch_page', args, 409)
  assert.equal(conflict.details.currentRevision, 2)
  const evidence = { projectId: p.id, expectedRevision: 2, pageId: p.order[0], items: [] }
  const saved = await call('save_page_evidence', evidence, 200, true, 'evidence')
  assert.deepEqual(await call('save_page_evidence', evidence, 200, true, 'evidence'), saved)
  assert.equal((await call('history', { projectId: p.id })).length, 3)
})

test('restoring an unclassified slide drops its later public visibility', async (t) => {
  const { call } = await start(t)
  const project = await call('create_project', { title: 'original' })
  const projectId = project.id,
    pageId = project.order[0]
  await call('set_page_visibility', { projectId, pageId, expectedRevision: 1, visibility: 'public' })
  const restored = await call('restore', { projectId, pageId, expectedRevision: 2, revision: 1 })
  assert.equal(restored.pages[0].visibility, project.pages[0].visibility)
  assert.deepEqual((await call('search_memory', { projectId, query: 'original' })).hits, [])
})

test('background operations expose progress, retain completed results and cancel in-flight embeddings', async (t) => {
  const { call, dir } = await start(t, true)
  const p = await call('create_project', { title: 'Queue' })
  const projectId = p.id
  await call('set_page_visibility', {
    projectId,
    expectedRevision: 1,
    pageId: p.order[0],
    visibility: 'public'
  })
  const submit = (query) => call('start_job', { task: { name: 'search_memory', args: { projectId, query } } })
  const first = await submit('delay-query')
  const args = { projectId, jobId: first.jobId }
  for (let i = 0; i < 100; i++) {
    if (
      await access(join(dir, 'started')).then(
        () => true,
        () => false
      )
    )
      break
    await sleep(20)
  }
  const running = await call('get_job', args)
  assert.equal(running.progress.stage, 'embedding')
  assert.equal((await call('cancel_job', args)).status, 'cancelled')
  await sleep(100)
  assert.equal((await call('get_job', args)).status, 'cancelled')
  const second = await submit('Queue')
  const next = { projectId, jobId: second.jobId }
  await call('get_job', next, 404, true)
  let completed
  for (let i = 0; i < 100; i++) {
    completed = await call('get_job', next)
    if (completed.status === 'completed') break
    await sleep(30)
  }
  assert.equal(completed.status, 'completed')
  assert.equal(completed.result.revision, 2)
  assert.deepEqual(await call('get_job', next), completed)
  await call('set_page_visibility', {
    projectId,
    expectedRevision: 2,
    pageId: p.order[0],
    visibility: 'internal'
  })
  assert.equal((await call('get_job', next)).result, undefined)
})

test(
  'CLI watch reports a project revision and subsequent edits on the same stream',
  { timeout: 15000 },
  async (t) => {
    const { call, env } = await start(t)
    const project = await call('create_project', { title: 'watch' })
    const watcher = spawn(process.execPath, ['scripts/openpacket.mjs', 'watch', project.id], {
      env,
      stdio: ['ignore', 'pipe', 'inherit']
    })
    t.after(() => watcher.kill('SIGKILL'))
    const lines = createInterface({ input: watcher.stdout })[Symbol.asyncIterator]()
    const event = async () => JSON.parse((await lines.next()).value)
    assert.equal((await event()).revision, 1)
    await call('rename_project', { projectId: project.id, expectedRevision: 1, title: 'user edit' })
    const change = await event()
    assert.equal(change.id, project.id)
    assert.equal(change.revision, 2)
    assert.equal(change.command, 'rename_project')
  }
)

test('paired tab, viewer and single-use tickets remain bound to the workspace selected at pairing', async (t) => {
  const { origin, env, call } = await start(t)
  const next = await call('create_workspace', { name: 'Studio' }, 200, true)
  const post = (path, id, body, authorization) =>
    fetch(origin + '/api/' + path + '?workspace=' + id, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) },
      body: JSON.stringify(body)
    })
  const issue = await post('pair', 'default', {}, 'Bearer ' + env.OPENPACKET_ADMIN_TOKEN)
  const ticket = await issue.json()
  assert.equal((await post('pair', next.id, { ticket: ticket.ticket })).status, 403)
  const paired = await post('pair', 'default', { ticket: ticket.ticket })
  assert.equal(paired.status, 200)
  const cookie = paired.headers.getSetCookie()[0].split(';')[0]
  const tab = 'Tab ' + (await paired.json()).session
  const read = { name: 'get_workspace' }
  assert.equal((await post('execute', next.id, read, tab)).status, 403)
  assert.equal((await post('execute', 'default', read, tab)).status, 200)
  const response = await fetch(origin + '/?workspace=' + next.id, { headers: { cookie } })
  assert.doesNotMatch(await response.text(), /Studio/)
  const invite = await (await post('pair', 'default', { targetId: next.id }, tab)).json()
  assert.equal((await post('pair', 'default', invite)).status, 403)
  const moved = await post('pair', next.id, invite)
  assert.equal(moved.status, 200)
  const viewer = moved.headers.getSetCookie()[0].split(';')[0]
  for (const [workspace, status] of [
    [next.id, 200],
    ['default', 403]
  ]) {
    const events = await fetch(origin + '/api/skills/events?workspace=' + workspace, {
      headers: { cookie: viewer }
    })
    await events.body?.cancel()
    assert.equal(events.status, status)
  }
  const invalid = await post('pair', 'default', { targetId: 'missing' }, tab)
  assert.equal(invalid.status, 404)
  assert.equal((await invalid.json()).error.code, 'unknown_workspace')
  const nextTab = 'Tab ' + (await moved.json()).session
  assert.equal((await post('pair', next.id, invite)).status, 403)
  assert.deepEqual((await (await post('execute', next.id, read, nextTab)).json()).data, next)
  assert.equal((await post('execute', 'default', read, nextTab)).status, 403)
})

test('a copied slide ID resolves only a current slide in an accessible project', async (t) => {
  const { call, env } = await start(t, false, { OPENPACKET_EDITOR_PROJECTS: '' })
  const p = await call('create_project', { title: 'First' }, 200, true)
  const projectId = p.id
  const q = await call('create_project', { title: 'Second' }, 200, true)
  const updated = await call(
    'add_page',
    { projectId, expectedRevision: p.revision, title: 'Find me' },
    200,
    true
  )
  const pageId = updated.order[1]
  await call('get_editor_context', { pageId }, 404)
  await call('get_editor_context', { pageId, projectId: q.id }, 404, true)
  const cli = (...args) =>
    promisify(execFile)(process.execPath, ['scripts/openpacket.mjs', 'call', ...args], { env })
  const { stdout } = await cli('get_editor_context', '--json', JSON.stringify({ pageId }))
  const context = JSON.parse(stdout)
  assert.equal(context.projectId, projectId)
  assert.equal(context.pageId, pageId)
  assert.equal(context.pageTitle, 'Find me')
  assert.equal(context.revision, updated.revision)
  assert.deepEqual(context.editors, [])
  await call('delete_page', { projectId, pageId, expectedRevision: updated.revision }, 200, true)
  await call('get_editor_context', { pageId }, 404, true)
})
