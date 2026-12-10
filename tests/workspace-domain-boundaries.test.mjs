import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { withWorkspace, workspaceDirectory } from '../src/lib/server/workspace.ts'
import { prepareImport } from '../src/lib/server/domains/library/import-pages.ts'
import { fileEvidenceStatus } from '../src/lib/server/domains/knowledge/evidence-index.ts'
import { importSkill, listSkills, readSkill, skillRoot, writeSkill } from '../src/lib/server/domains/authoring-skills/catalog.ts'
import { signCopyPreview, verifyCopyPreview } from '../src/lib/server/domains/library/copy-preview.ts'
import { signExport, verifyExport } from '../src/lib/server/domains/history/export-proof.ts'
import { createBackup } from '../src/lib/server/domains/history/backup.ts'
import { restoreBackup } from '../src/lib/server/domains/history/restore-copy.ts'
import { initializeMemory, readEmbeddings } from '../src/lib/server/domains/memory/vectors.ts'

const personal = { id: 'default', name: 'Personal' }
const pitch = { id: '11111111-1111-4111-8111-111111111111', name: 'Pitch deck' }

function workspaceFixture(t) {
  const previous = process.env.OPENPACKET_DATA
  const root = mkdtempSync(join(tmpdir(), 'workspace-boundaries-'))
  process.env.OPENPACKET_DATA = join(root, 'workspaces')
  const paths = [personal, pitch].map((workspace) => withWorkspace(workspace, workspaceDirectory))
  for (const path of paths) mkdirSync(path, { recursive: true })
  t.after(() => {
    if (previous === undefined) delete process.env.OPENPACKET_DATA
    else process.env.OPENPACKET_DATA = previous
    rmSync(root, { recursive: true, force: true })
  })
  return { root, personalPath: paths[0], pitchPath: paths[1] }
}

test('import and evidence share a boundary for foreign workspace paths, including case variants', (t) => {
  const { root, personalPath, pitchPath } = workspaceFixture(t)
  const foreign = join(personalPath, 'slide.html')
  const own = join(pitchPath, 'slide.html')
  const outside = join(root, 'slide.html')
  for (const path of [foreign, own, outside]) writeFileSync(path, '<p>sample</p>')
  withWorkspace(pitch, () => {
    assert.equal(fileEvidenceStatus(foreign), 'blocked')
    assert.equal(fileEvidenceStatus(own), 'available')
    assert.equal(fileEvidenceStatus(pitchPath), 'unavailable')
    assert.equal(fileEvidenceStatus(outside), 'available')
    assert.equal(prepareImport({ root, files: [{ path: 'slide.html' }] }).valid, true)
    assert.throws(() => prepareImport({ root: personalPath, files: [{ path: 'slide.html' }] }))
    const alias = join(root, 'WORKSPACES', 'DEFAULT', 'SLIDE.HTML')
    if (existsSync(alias)) {
      assert.equal(fileEvidenceStatus(alias), 'blocked')
      assert.throws(() => prepareImport({ root: dirname(alias), files: [{ path: 'SLIDE.HTML' }] }))
    }
    const hardLink = join(root, 'linked.html')
    linkSync(foreign, hardLink)
    assert.equal(fileEvidenceStatus(hardLink), 'blocked')
    assert.equal(prepareImport({ root, files: [{ path: 'linked.html' }] }).valid, false)
  })
})

test('skill reads and clones reject hard-linked documents', (t) => {
  const { personalPath } = workspaceFixture(t)
  const foreign = join(personalPath, 'brief.md')
  writeFileSync(foreign, 'workspace-owned brief')
  const body = (name) => `---\nname: ${name}\ndescription: A writing skill\n---\n\n[Reference](brief.md)\n`
  withWorkspace(pitch, () => {
    const original = writeSkill({ id: 'repository:draft', body: body('draft'), create: true })
    const root = skillRoot()
    linkSync(foreign, join(root, 'draft', 'brief.md'))
    assert.deepEqual(readSkill(original.id).missingReferences, ['brief.md'])
    assert.throws(() => importSkill({
      id: 'repository:copy',
      body: body('copy'),
      cloneFrom: original.id,
      sourceHash: original.hash
    }))
    assert.equal(existsSync(join(root, 'copy')), false)
    const newFolder = join(root, 'linked')
    mkdirSync(newFolder)
    linkSync(join(root, 'draft', 'SKILL.md'), join(newFolder, 'SKILL.md'))
    assert.throws(() => readSkill('repository:linked'))
    assert.ok(!listSkills().some(({ id }) => id === 'repository:linked'))
  })
})

test('copy and export proofs bind the workspace ID even if workspaces have the same key material', (t) => {
  const { personalPath, pitchPath } = workspaceFixture(t)
  const copy = {
    sourceProjectId: 'source', sourceRevision: 1, sourceCurrentRevision: 2,
    targetProjectId: 'target', targetRevision: 2, pageIds: ['page']
  }
  const exported = {
    projectId: 'source', revision: 1, format: 'pdf', pageIds: ['page'], bytes: Buffer.from('document')
  }
  const [copyProof, exportProof] = withWorkspace(personal, () => {
    const copyProof = signCopyPreview(copy), exportProof = signExport(exported)
    assert.equal(verifyCopyPreview(copy, copyProof), true)
    assert.equal(verifyExport(exported, exportProof), true)
    return [copyProof, exportProof]
  })
  writeFileSync(join(pitchPath, 'export-proof.key'), readFileSync(join(personalPath, 'export-proof.key')))
  withWorkspace(pitch, () => {
    assert.equal(verifyCopyPreview(copy, copyProof), false)
    assert.equal(verifyExport(exported, exportProof), false)
    assert.equal(verifyExport(exported, signExport(exported)), true)
  })
})

function projectDatabase(path) {
  const sql = new DatabaseSync(path)
  sql.exec(`CREATE TABLE projects(id TEXT PRIMARY KEY,revision INTEGER,updated INTEGER,data TEXT);
    CREATE TABLE versions(version INTEGER PRIMARY KEY,source TEXT,wiki TEXT);
    CREATE TABLE history(project TEXT,revision INTEGER,at INTEGER,kind TEXT,label TEXT,data TEXT,PRIMARY KEY(project,revision))`)
  return sql
}

test('an explicit backup can restore project content without adopting a foreign evidence file', (t) => {
  const { personalPath, pitchPath } = workspaceFixture(t)
  const file = join(personalPath, 'reference.txt')
  writeFileSync(file, 'reference')
  const from = projectDatabase(join(personalPath, 'portfolio.sqlite'))
  const to = projectDatabase(join(pitchPath, 'portfolio.sqlite'))
  const p = {
    id: 'project', type: 'portfolio', pageSize: { unit: 'px', width: 1280, height: 720 }, revision: 1,
    pages: [{ id: 'page', version: 1 }], order: ['page'], slideGroups: [],
    evidence: [{ id: 'reference', source: { kind: 'file', pageId: 'page', version: '1', path: file } }]
  }
  try {
    const slide = JSON.stringify({ title: 'Owned page', html: '<p>Owned content</p>', notes: '', css: '', js: '' })
    from.prepare('INSERT INTO versions VALUES(?,?,?)').run(1, slide, JSON.stringify({ id: 'page' }))
    from.prepare('INSERT INTO projects VALUES(?,?,?,?)').run(p.id, p.revision, 1, JSON.stringify(p))
    from.prepare('INSERT INTO history VALUES(?,?,?,?,?,?)').run(p.id, p.revision, 1, 'save', 'Saved', JSON.stringify(p))
    const backup = withWorkspace(personal, () => createBackup(from, p.id))
    const restored = withWorkspace(pitch, () => restoreBackup(to, backup))
    assert.deepEqual(restored.externalReferences, [
      { kind: 'file', path: file, included: false, available: false }
    ])
    assert.notEqual(restored.projectId, p.id)
    assert.equal(to.prepare('SELECT source FROM versions').get().source, slide)
  } finally {
    from.close()
    to.close()
  }
})

test('memory vectors are read from their database even when project and content identifiers match', async (t) => {
  const { personalPath, pitchPath } = workspaceFixture(t)
  const statements = [personalPath, pitchPath].map((path) => projectDatabase(join(path, 'portfolio.sqlite')))
  const text = 'Same indexed text'
  const hash = createHash('sha256').update(text).digest('hex')
  const graph = {
    nodes: new Map([['page', { article: { title: text, body: '', notes: '' }, references: [] }]]),
    filesUnchanged: () => true
  }
  const model = {
    modelId: 'fixture',
    async embed(texts) {
      assert.deepEqual(texts, ['query'])
      return [[1, 0]]
    }
  }
  try {
    for (const [index, sql] of statements.entries()) {
      initializeMemory(sql)
      sql.prepare('INSERT INTO projects VALUES(?,?,?,?)').run('project', 1, 0, '{}')
      sql.prepare('INSERT INTO memory_vectors VALUES(?,?,?,?,?)').run(
        'project', 'public', model.modelId, hash,
        new Uint8Array(new Float32Array(index === 0 ? [1, 0] : [0, 1]).buffer)
      )
    }
    const [portfolio, deck] = await Promise.all(statements.map((sql) =>
      readEmbeddings(sql, 'project', 1, 'public', graph, 'query', model)
    ))
    assert.deepEqual([...portfolio.pages.keys()], ['page'])
    assert.deepEqual([...deck.pages.keys()], [])
  } finally {
    for (const sql of statements) sql.close()
  }
})
