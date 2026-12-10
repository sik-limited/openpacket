import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import {
  importSkill, listSkills, readSkill, skillRoot, writeSkill
} from '../src/lib/server/domains/authoring-skills/catalog.ts'
import { fileEvidenceAvailable } from '../src/lib/server/domains/knowledge/evidence-index.ts'
import { localEmbeddingProvider } from '../src/lib/server/domains/knowledge/local-embedding.ts'
import { withWorkspace, workspaceDirectory } from '../src/lib/server/workspace.ts'
import { GET as skillEvents } from '../src/routes/api/skills/events/+server.ts'

const portfolio = { id: 'default', name: 'Portfolio' }
const pitch = { id: '11111111-1111-4111-8111-111111111111', name: 'Pitch deck' }
const bundled = 'repository:portfolio-case-study'
const draft = 'repository:draft'
const source = (name, body) => `---\nname: ${name}\ndescription: Writing guide\n---\n\n${body}\n`

function setEnv(t, key, value) {
  const previous = process.env[key]
  process.env[key] = value
  t.after(() => {
    if (previous === undefined) delete process.env[key]
    else process.env[key] = previous
  })
}

function isolate(t) {
  const directory = mkdtempSync(join(tmpdir(), 'workspace-knowledge-'))
  setEnv(t, 'OPENPACKET_DATA', join(directory, 'workspaces'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}

test('same-name writing skills stay private and bundled skills can be copied into a workspace', (t) => {
  isolate(t)
  const portfolioSkill = withWorkspace(portfolio, () =>
    writeSkill({ id: draft, body: source('draft', 'Portfolio notes'), create: true })
  )
  const pitchSkill = withWorkspace(pitch, () => {
    assert.deepEqual(listSkills().map(({ id }) => id), [bundled])
    assert.throws(() => readSkill(draft))
    return writeSkill({ id: draft, body: source('draft', 'Pitch deck notes'), create: true })
  })
  withWorkspace(portfolio, () => {
    assert.equal(readSkill(draft).hash, portfolioSkill.hash)
    assert.notEqual(readSkill(draft).hash, pitchSkill.hash)
    const base = readSkill(bundled)
    assert.equal(base.readOnly, true)
    assert.throws(() => writeSkill({ id: bundled, body: base.body, expectedHash: base.hash }))
    const shadow = join(skillRoot(), 'portfolio-case-study')
    mkdirSync(shadow)
    writeFileSync(join(shadow, 'SKILL.md'), source('portfolio-case-study', 'Private shadow'))
    assert.equal(readSkill(bundled).hash, base.hash)
    const copy = importSkill({
      id: 'repository:my-style',
      body: source('my-style', 'My private version'),
      cloneFrom: bundled,
      sourceHash: base.hash
    })
    assert.equal(copy.skill.readOnly, undefined)
  })
  withWorkspace(pitch, () => {
    assert.equal(readSkill(draft).hash, pitchSkill.hash)
    assert.throws(() => readSkill('repository:my-style'))
  })
})

test('evidence availability cannot cross the workspace boundary through a local path', (t) => {
  const directory = isolate(t)
  const portfolioFile = withWorkspace(portfolio, () => {
    const folder = workspaceDirectory()
    mkdirSync(folder, { recursive: true })
    const path = join(folder, 'portfolio.txt')
    writeFileSync(path, 'private')
    assert.equal(fileEvidenceAvailable(path), true)
    return path
  })
  const sharedFile = join(directory, 'chosen-external.txt')
  writeFileSync(sharedFile, 'shared')
  withWorkspace(pitch, () => {
    const folder = workspaceDirectory()
    mkdirSync(folder, { recursive: true })
    const alias = join(folder, 'other.txt')
    symlinkSync(portfolioFile, alias)
    assert.equal(fileEvidenceAvailable(alias), false)
    assert.equal(fileEvidenceAvailable(portfolioFile), false)
    assert.equal(fileEvidenceAvailable(sharedFile), true)
  })
})

test('skill change notifications are delivered only to watchers in the selected workspace', async (t) => {
  isolate(t)
  const watch = (workspace) => withWorkspace(workspace, () => {
    const request = new Request('http://127.0.0.1/api/skills/events')
    const reader = skillEvents({ request }).body.getReader()
    t.after(() => reader.cancel())
    return reader
  })
  const portfolioEvents = watch(portfolio)
  const pitchEvents = watch(pitch)
  const changed = async (reader, timeout) => {
    const event = await Promise.race([reader.read(), delay(timeout, null, { ref: false })])
    return event?.value ? new TextDecoder().decode(event.value) : null
  }
  const expected = 'data: changed\n\n'
  assert.equal(await changed(portfolioEvents, 2000), expected)
  assert.equal(await changed(pitchEvents, 2000), expected)
  const pendingPortfolioEvent = changed(portfolioEvents, 3000)
  withWorkspace(pitch, () => writeSkill({ id: draft, body: source('draft', 'Pitch'), create: true }))
  assert.equal(await changed(pitchEvents, 2000), expected)
  assert.equal(await Promise.race([pendingPortfolioEvent, delay(200, null)]), null)
  withWorkspace(portfolio, () => writeSkill({ id: draft, body: source('draft', 'Portfolio'), create: true }))
  assert.equal(await pendingPortfolioEvent, expected)
})

test('local embedding processes inherit only the selected workspace as their data directory', async (t) => {
  const directory = isolate(t)
  const executable = join(directory, 'embedding')
  writeFileSync(executable, `#!/usr/bin/env node
const fs = require('node:fs')
const { texts } = JSON.parse(fs.readFileSync(0, 'utf8'))
const sameDirectory = fs.realpathSync(process.env.OPENPACKET_DATA) === fs.realpathSync(process.cwd())
const count = fs.existsSync('inputs.json') ? JSON.parse(fs.readFileSync('inputs.json', 'utf8')).length : 0
fs.writeFileSync('inputs.json', JSON.stringify(texts))
process.stdout.write(JSON.stringify({ vectors: [[count, Number(sameDirectory)]] }))
`, { mode: 0o700 })
  setEnv(t, 'OPENPACKET_EMBED_BINARY', executable)
  setEnv(t, 'OPENPACKET_EMBED_MODEL', 'fixture')
  const embed = (workspace, texts) => withWorkspace(workspace, () => localEmbeddingProvider().embed(texts))
  assert.deepEqual(await Promise.all([
    embed(portfolio, ['portfolio', 'personal']),
    embed(pitch, ['pitch'])
  ]), [[[0, 1]], [[0, 1]]])
  assert.deepEqual(await Promise.all([
    embed(portfolio, ['next']),
    embed(pitch, ['next'])
  ]), [[[2, 1]], [[1, 1]]])
})
