import { command, upload, download } from './commands.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, writeFile, rm, cp } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { chromium } from 'playwright'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const env = { ...process.env }
for (const key of ['OPENPACKET_ADMIN_TOKEN', 'OPENPACKET_EDITOR_TOKEN', 'OPENPACKET_EDITOR_PROJECTS',
  'OPENPACKET_WORKSPACE', 'OPENPACKET_CONVERSATION_ID', 'CODEX_THREAD_ID']) delete env[key]
const builtinId = 'repository:portfolio-case-study'
const skillId = 'repository:q8-guide'
const fileBody = '---\nname: q8-guide\ndescription: Workspace writing guide\n---\n\nARCHIVED_GUIDE_Q8\n'

async function launch(repo, data) {
  const finder = createServer().listen(0, '127.0.0.1')
  await once(finder, 'listening')
  const { port } = finder.address()
  await new Promise((resolve) => finder.close(resolve))
  const origin = `http://127.0.0.1:${port}`
  const server = spawn(process.execPath, [join(process.cwd(), 'build')], {
    cwd: repo,
    env: { ...env, BODY_SIZE_LIMIT: '256M', OPENPACKET_DATA: data, OPENPACKET_SAMPLES: 'off', OPENPACKET_LLM: 'off', PORT: String(port), ORIGIN: origin, HOST: '127.0.0.1' },
    stdio: 'ignore'
  })
  for (let i = 0; i < 100; i++) {
    if ((await fetch(origin).catch(() => null))?.ok) return { origin, server }
    await delay(100)
  }
  server.kill('SIGKILL')
  throw Error('OpenPacket did not respond')
}

async function connect(origin, workspace) {
  const client = new Client({ name: 'authoring-q8', version: '1' })
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ['scripts/mcp.mjs'],
    env: { ...env, OPENPACKET_URL: origin, ...(workspace ? { OPENPACKET_WORKSPACE: workspace } : {}) }
  }))
  return client
}

async function stdio(client, name, args = {}, ok = true) {
  const result = await client.callTool({ name, arguments: args })
  assert.equal(!!result.isError, !ok, JSON.stringify(result))
  return JSON.parse(result.content[0].text)
}

function web(page, name, args = {}) {
  return page.evaluate(({ name, args }) => window.registered[name].execute(args), { name, args })
}

async function webEditor(browser, origin, projectId) {
  const page = await browser.newPage()
  await page.addInitScript(() => {
    window.registered = {}
    Object.defineProperty(document, 'modelContext', { value: {
      registerTool(tool) { window.registered[tool.name] = tool }
    } })
  })
  await page.goto(`${origin}/p/${projectId}`)
  await page.waitForFunction(() => !!window.registered.get_authoring_skill)
  return page
}

function seedArchivedAssignments(data, project, skills) {
  const [workspace, builtin, personal] = skills
  const snapshotKey = (skill) => `${skill.id}@${skill.hash}`
  const [first, cover, off, privatePage] = project.order
  const state = JSON.stringify({
    ...project,
    authoringSkills: {
      defaultHash: snapshotKey(workspace),
      pages: {
        [cover]: { mode: 'skill', hash: snapshotKey(builtin) },
        [off]: { mode: 'none' },
        [privatePage]: { mode: 'skill', hash: snapshotKey(personal) }
      },
      snapshots: Object.fromEntries(skills.map((skill) => [snapshotKey(skill), skill]))
    }
  })
  const database = new DatabaseSync(join(data, 'default', 'portfolio.sqlite'))
  try {
    database.prepare('UPDATE projects SET data=? WHERE id=?').run(state, project.id)
    database.prepare('UPDATE history SET data=? WHERE project=? AND revision=?').run(state, project.id, project.revision)
  } finally {
    database.close()
  }
  return { first, cover, off, privatePage }
}

test('workspace skills are shared explicitly, and archived assignments still read and restore', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'authoring-q8-'))
  const repo = join(root, 'repo'), emptyRepo = join(root, 'empty-repo')
  const data = join(root, 'data'), emptyData = join(root, 'empty-data')
  const skillFile = join(data, 'default', 'skills', 'q8-guide', 'SKILL.md')
  await cp('.agents/skills/portfolio-case-study', join(repo, '.agents/skills/portfolio-case-study'), { recursive: true })
  await mkdir(emptyRepo)
  const servers = [], clients = []
  let browser
  t.after(async () => {
    await browser?.close()
    await Promise.all(clients.map((client) => client.close()))
    for (const server of servers) server.kill('SIGKILL')
    await rm(root, { recursive: true, force: true })
  })

  const firstServer = await launch(repo, data)
  const { origin } = firstServer
  servers.push(firstServer.server)
  const call = (...args) => command(origin, ...args)
  let project = await call('create_project', { title: 'Legacy portfolio' })
  const projectId = project.id
  for (const title of ['Cover', 'Disabled', 'Archived personal'])
    project = await call('add_page', { projectId, expectedRevision: project.revision, title })
  const secondProject = await call('create_project', { title: 'New portfolio' })
  const legacyRevision = project.revision
  const { skill: original } = await call('create_skill_file', { body: fileBody })
  const builtin = (await call('get_authoring_skill', { skillId: builtinId })).skill
  const personalBody = 'ARCHIVED_PERSONAL_Q8'
  const privateId = 'personal:q8-draft'
  const { first, cover, off, privatePage } = seedArchivedAssignments(data, project, [original, builtin, {
    id: privateId, name: 'q8-draft', description: 'Archived personal guide', source: 'personal',
    body: personalBody, hash: createHash('sha256').update(personalBody).digest('hex')
  }])

  browser = await chromium.launch({ channel: existsSync(chromium.executablePath()) ? 'chromium' : 'chrome' })
  const page = await webEditor(browser, origin, projectId)
  const client = await connect(origin)
  clients.push(client)
  assert.ok(!(await client.listTools()).tools.some((tool) => tool.name === 'set_authoring_skill'))
  assert.equal(await page.evaluate(() => !!window.registered.set_authoring_skill), false)
  await call('set_authoring_skill', { projectId, pageId: first, expectedRevision: legacyRevision, mode: 'skill', skillId }, 404)
  assert.equal((await call('get_project', { projectId })).revision, legacyRevision)

  assert.equal(original.scope, 'personal')
  assert.equal((await call('get_authoring_skill', { skillId })).skill.scope, 'personal')
  assert.ok(!(await stdio(client, 'list_authoring_skills')).some(({ id }) => id === skillId))
  assert.equal((await stdio(client, 'get_authoring_skill', { skillId }, false)).code, 'not_found')
  assert.equal((await web(page, 'get_authoring_skill', { skillId })).ok, false)
  await call('set_skill_scope', { id: skillId, scope: 'shared', expectedHash: '0'.repeat(64) }, 409)
  const manager = await browser.newPage({ locale: 'en-US' })
  await manager.goto(`${origin}/skills?id=${encodeURIComponent(skillId)}`)
  const access = manager.getByRole('combobox', { name: 'Access', exact: true })
  await access.waitFor()
  assert.equal(await access.inputValue(), 'personal')
  const shared = manager.waitForResponse((response) =>
    response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/execute' &&
    response.request().postDataJSON()?.name === 'set_skill_scope')
  await access.selectOption('shared')
  assert.ok((await shared).ok())
  await manager.goto(`${origin}/skills`)
  await manager.locator('.skill-group').filter({ hasText: 'Workspace skills' }).getByText('q8-guide', { exact: true }).waitFor()
  const changedBody = fileBody.replace('ARCHIVED_GUIDE_Q8', 'CURRENT_GUIDE_Q8')
  await writeFile(skillFile, changedBody)
  const live = await stdio(client, 'get_authoring_skill', { skillId })
  assert.equal(live.skill.scope, 'shared')
  assert.equal(live.skill.body, changedBody)
  assert.notEqual(live.skill.hash, original.hash)
  assert.deepEqual(await web(page, 'get_authoring_skill', { skillId }), live)
  const secondPage = await webEditor(browser, origin, secondProject.id)
  assert.deepEqual(await web(secondPage, 'get_authoring_skill', { skillId }), live)
  assert.deepEqual(await web(secondPage, 'list_authoring_skills', {}), await stdio(client, 'list_authoring_skills'))
  assert.equal((await call('get_project', { projectId: secondProject.id })).revision, secondProject.revision)

  const otherWorkspace = await call('create_workspace', { name: 'Separate workspace' })
  const otherClient = await connect(origin, otherWorkspace.id)
  clients.push(otherClient)
  assert.ok(!(await stdio(otherClient, 'list_authoring_skills')).some(({ id }) => id === skillId))
  assert.equal((await stdio(otherClient, 'get_authoring_skill', { skillId }, false)).code, 'not_found')

  const archiveArgs = { projectId, pageId: first, atRevision: legacyRevision }
  const archived = await stdio(client, 'get_authoring_skill', archiveArgs)
  assert.equal(archived.skill.body, fileBody)
  assert.equal(archived.skill.hash, original.hash)
  assert.equal(archived.mode, 'inherit')
  assert.equal(archived.diskStatus, 'changed')
  assert.deepEqual(await web(page, 'get_authoring_skill', archiveArgs), archived)
  assert.equal((await stdio(client, 'get_authoring_skill', { projectId, pageId: cover })).skill.id, builtinId)
  assert.equal((await stdio(client, 'get_authoring_skill', { projectId, pageId: off })).mode, 'none')
  assert.equal((await stdio(client, 'get_authoring_skill', { projectId, pageId: privatePage })).skill, null)
  assert.equal((await call('get_authoring_skill', { projectId, pageId: privatePage })).skill.body, personalBody)
  assert.equal((await call('get_page', { projectId, pageId: first })).authoringSkill, undefined)
  assert.equal((await call('get_page', archiveArgs)).authoringSkill.hash, original.hash)
  assert.equal((await call('get_project', { projectId })).authoringSkills, undefined)
  assert.ok((await call('get_project', { projectId, atRevision: legacyRevision })).authoringSkills.defaultHash)

  await call('set_skill_scope', { id: skillId, scope: 'personal' })
  await manager.locator('.skill-group').filter({ hasText: 'Personal skills' }).getByText('q8-guide', { exact: true }).waitFor()
  assert.equal((await web(secondPage, 'get_authoring_skill', { skillId })).ok, false)
  assert.equal((await stdio(client, 'get_authoring_skill', archiveArgs)).skill.body, fileBody)
  const backupRef = await call('create_backup', { projectId })
  const backup = await download(origin, backupRef.fileId)

  const restoredServer = await launch(emptyRepo, emptyData)
  servers.push(restoredServer.server)
  const restoredOrigin = restoredServer.origin
  const copied = await command(restoredOrigin, 'restore_backup', { fileId: await upload(restoredOrigin, backup) })
  assert.notEqual(copied.projectId, projectId)
  const restoredProject = await command(restoredOrigin, 'get_project', { projectId: copied.projectId })
  const restoredPage = await webEditor(browser, restoredOrigin, copied.projectId)
  const read = await web(restoredPage, 'get_authoring_skill', { projectId: copied.projectId, pageId: restoredProject.order[0] })
  assert.equal(read.skill.body, fileBody)
  assert.equal(read.skill.hash, original.hash)
  assert.equal(read.diskStatus, 'missing')
  assert.equal((await web(restoredPage, 'get_authoring_skill', { skillId })).ok, false)
  assert.equal((await command(restoredOrigin, 'get_authoring_skill', {
    projectId: copied.projectId, pageId: restoredProject.order[3]
  })).skill.body, personalBody)
})
