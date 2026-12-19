import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const pixel = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/WQAAAABJRU5ErkJggg==',
  'base64'
)

async function upload(run, bytes) {
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const { fileId } = await run('begin_file_upload', { size: bytes.length, sha256 })
  for (let offset = 0; offset < bytes.length; offset += 48000) {
    const base64 = bytes.subarray(offset, offset + 48000).toString('base64')
    await run('append_file_chunk', { fileId, offset, base64 })
  }
  await run('get_file_upload', { fileId })
  await run('finish_file_upload', { fileId })
  return fileId
}

async function download(run, { fileId }) {
  let offset = 0
  const chunks = []
  for (;;) {
    const chunk = await run('read_file_chunk', { fileId, offset })
    chunks.push(Buffer.from(chunk.base64, 'base64'))
    if (chunk.eof) break
    assert.ok(chunk.nextOffset > offset)
    offset = chunk.nextOffset
  }
  await run('release_file', { fileId })
  return Buffer.concat(chunks)
}

// Run the same workflow in separate workspaces, deliberately reusing names and receipt keys.
export async function scenario(run, id, label, root) {
  assert.equal((await run('get_workspace')).id, id)
  assert.equal((await run('list_workspaces')).currentId, id)
  await run('rename_workspace', { name: 'Renamed ' + label })
  await run('create_workspace', { name: 'Extra ' + label })
  assert.equal((await run('get_editor_context')).workspace.id, id)
  assert.deepEqual(await run('list_projects'), [])
  const pageSize = { width: 640, height: 360, unit: 'px' }
  let p = await run('create_project', { title: label, pageSize, _options: { requestId: 'same' } })
  const projectId = p.id,
    pageId = p.order[0]
  const read = (name, args = {}) => run(name, { projectId, ...args })
  const at = (name, args = {}) => read(name, { revision: p.revision, ...args })
  async function edit(name, args = {}) {
    p = await read(name, { expectedRevision: p.revision, ...args })
  }
  assert.equal((await read('get_project')).title, label)
  await edit('rename_project', { title: label + ' studio' })
  await edit('set_page_size', { pageSize: { ...pageSize, height: 400 } })

  const body = '---\nname: audit-guide\ndescription: Workspace writing guide\n---\n\n' + label
  await run('list_skill_files')
  const { skill, reused } = await run('create_skill_file', { body })
  assert.ok(!reused)
  await run('get_skill_file', { id: skill.id })
  const changed = await run('update_skill_file', { id: skill.id, body: body + ' updated', expectedHash: skill.hash })
  await run('set_skill_scope', { id: skill.id, scope: 'shared', expectedHash: changed.skill.hash })
  assert.ok((await run('list_authoring_skills')).some(({ id, scope }) => id === skill.id && scope === 'shared'))
  assert.equal((await run('get_authoring_skill', { skillId: skill.id })).skill.body, body + ' updated')

  const { hash } = await read('upload_asset', { name: 'test.png', fileId: await upload(run, pixel) })
  assert.deepEqual((await read('list_assets')).assets.map((a) => a.name).sort(), ['PretendardVariable.woff2', 'test.png'])
  assert.deepEqual(await download(run, await read('get_asset', { hash })), pixel)
  const duplicate = await read('duplicate_project')
  assert.notEqual(duplicate.projectId, projectId)
  assert.notEqual((await run('get_project', { projectId: duplicate.projectId })).order[0], pageId)
  const backupRef = await read('create_backup')
  const backup = await download(run, backupRef)
  assert.equal(createHash('sha256').update(backup).digest('hex'), backupRef.sha256)
  const restored = await run('restore_backup', { fileId: await upload(run, backup) })
  const target = await run('get_project', { projectId: restored.projectId })

  const text =
    '<h1 data-element-id="title">Orchid ' + label + '</h1><span data-common-key="person">Name</span>'
  await edit('patch_page', { pageId, operations: [{ op: 'set', part: 'html', text }] })
  await edit('set_page_visibility', { pageId, visibility: 'public' })
  await edit('set_common_value', { key: 'person', value: 'User', kind: 'name' })
  const { version } = await read('get_page', { pageId })
  await at('get_presentation_page', { pageId })
  const element = { sequenceId: null, pageId, elementId: 'title' }
  await read('inspect_presentation_page', { sequenceId: null, pageId })
  await edit('set_sequence_text', { ...element, sourceVersion: version, text: 'Alternate' })
  await edit('clear_sequence_text', element)
  await edit('set_presentation_numbering', { sequenceId: null, numberCover: true })
  await read('compare_presentations')
  await at('preview_source_change', { pageId, elementId: 'title', text: 'Updated' })
  await at('preview_common_change', { key: 'person', value: 'Updated' })
  await at('get_thumbnail', { version })
  const artifact = await at('export_portfolio', { pageId, format: 'png', scale: 1 })
  const saved = await read('save_submission', {
    fileId: artifact.fileId,
    company: 'Company',
    role: 'Design',
    posting: ''
  })
  await read('list_submissions')
  await run('get_submission', { id: saved.id })
  const copy = { sourceProjectId: projectId, sourceRevision: p.revision, pageIds: [pageId] }
  const { token } = await run('preview_copy_pages', {
    ...copy,
    targetProjectId: target.id,
    targetRevision: target.revision
  })
  await run('copy_pages', { projectId: target.id, expectedRevision: target.revision, ...copy, token })

  await edit('save_page_evidence', { pageId, items: [] })
  await read('get_page_evidence', { pageId })
  await read('get_public_evidence', { pageId })
  const job = 'Design'
  await edit('save_requirement_links', { job, links: [] })
  await read('get_requirement_links', { jobHash: p.jobHash })
  await read('match_job', { job })
  await read('review_recommendation', { job, limit: 1 })
  await read('get_wiki')
  await read('get_page_context', { pageId })
  await read('generate_wiki_summary', { pageId })
  await read('get_wiki_summary', { pageId })
  const search = { query: 'Orchid', semantic: false }
  await read('search_memory', search)
  const { jobId } = await run('start_job', {
    task: { name: 'search_memory', args: { projectId, ...search } }
  })
  await read('get_job', { jobId })
  await read('cancel_job', { jobId })
  await run('check_claims', {
    claims: [1, 2].map((n) => ({
      id: String(n),
      caseId: 'example',
      pageId,
      original: 'Growth',
      metric: 'sales',
      value: n,
      unit: '%'
    }))
  })
  await read('check_project_claims')
  await edit('create_change_proposal', {
    changes: [{ id: 'edit', pageId, expectedVersion: version, dependsOn: [], title: 'Updated' }]
  })
  const proposalId = p.proposals[0].id
  await read('preview_change_proposal', { proposalId })
  await edit('apply_change_proposal', { proposalId, changeIds: ['edit'] })

  await edit('add_page', { title: 'Second' })
  const second = p.order[1]
  for (const archived of [true, false]) await edit('set_page_archived', { pageId: second, archived })
  await edit('set_page_dependencies', { pageId: second, requires: [], companions: [pageId] })
  await edit('set_order', { order: [pageId, second] })
  await read('inspect_sequence')
  await edit('arrange_pages')
  await at('plan_board_layout', { action: 'auto' })
  await edit('move_page', { pageId, x: 20, y: 50 })
  await edit('move_pages', { positions: [{ pageId, x: 30, y: 60 }] })
  for (const locked of [true, false]) await edit('set_pages_locked', { pageIds: [pageId], locked })
  await edit('create_board_group', { name: 'Stack', pageIds: [pageId, second] })
  const groupId = p.stacks[0].id
  await edit('set_board_group_collapsed', { groupId, collapsed: true })
  await edit('remove_board_group', { groupId })
  await edit('save_sequence', { name: 'Named', order: [pageId] })
  const sequenceId = p.slideGroups[0].id
  await edit('transfer_group_page', { pageId: second, targetGroupId: sequenceId, index: 1 })
  await edit('detach_page', { pageId: second, groupId: sequenceId })
  await edit('insert_pages_into_sequence', { sequenceId, pageIds: [second], index: 1 })
  await edit('set_sequence_rules', { sequenceId, rules: { required: [], excluded: [], fixed: [] } })
  await edit('set_sequence_links', { sequenceId, nextGroupIds: [] })
  await edit('set_compositions', { compositions: [{ name: 'Selection', groupIds: [sequenceId] }] })
  assert.deepEqual(p.compositions[0].groupIds, [sequenceId])
  await edit('rename_sequence', { sequenceId, name: 'Updated' })
  await edit('load_sequence', { sequenceId: null })
  await edit('remove_sequence', { sequenceId })
  const source = { root, files: [{ path: 'slide.html' }] }
  await read('preview_import_pages', source)
  await edit('import_pages', source)
  await edit('delete_page', { pageId: p.importResult.pageIds[0] })
  await edit('undo')
  await edit('redo')
  await edit('create_sequence_from_submission', { submissionId: saved.id, name: 'From submission' })
  await edit('save_project')
  await read('history')
  await edit('restore', { revision: 1 })
  assert.equal((await read('get_editor_context')).workspace.id, id)
}
