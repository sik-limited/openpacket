import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import ELK from 'elkjs'
import { elkLayout, layoutScope } from '../src/lib/domains/board/model/elk-layout.ts'
import { selectionPositions } from '../src/lib/domains/board/model/selection-layout.ts'
import { command } from './commands.mjs'

test('board plans match the shared UI calculation and reject stale revisions', async (t) => {
  const listener = createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const { port } = listener.address()
  listener.close()
  const root = `http://127.0.0.1:${port}`,
    dir = await mkdtemp(join(tmpdir(), 'board-plan-'))
  const server = spawn(process.execPath, ['build'], {
    env: {
      ...process.env,
      OPENPACKET_DATA: dir,
      OPENPACKET_SAMPLES: 'off',
      HOST: '127.0.0.1',
      PORT: String(port),
      ORIGIN: root
    },
    stdio: 'ignore'
  })
  t.after(async () => {
    server.kill('SIGKILL')
    await rm(dir, { recursive: true, force: true })
  })
  for (let i = 0; i < 100; i++) {
    if ((await fetch(root).catch(() => null))?.ok) break
    await delay(80)
  }
  const call = (name, args, status = 200) => command(root, name, args, status)
  let project = await call('create_project', { title: 'board plan' })
  for (const title of ['two', 'three'])
    project = await call('add_page', { projectId: project.id, expectedRevision: project.revision, title })
  const ids = project.pages.map((page) => page.id)
  project = await call('move_pages', {
    projectId: project.id,
    expectedRevision: project.revision,
    positions: ids.map((pageId, i) => ({ pageId, x: i * 220, y: i * 80 }))
  })
  const options = { mode: 'down', gap: 72, wrapEvery: 2 }
  const input = {
    projectId: project.id,
    revision: project.revision,
    pageIds: ids,
    action: 'auto',
    ...options
  }
  const expected = await elkLayout(new ELK(), layoutScope(project, new Set(ids)), options)
  const plan = await call('plan_board_layout', input)
  assert.deepEqual(plan.positions, expected)
  const right = await call('plan_board_layout', {
    projectId: project.id,
    revision: project.revision,
    pageIds: ids,
    action: 'right'
  })
  assert.deepEqual(right.positions, selectionPositions(project.pages, [], 'right'))
  const next = await call('move_pages', {
    projectId: project.id,
    expectedRevision: plan.revision,
    positions: plan.positions
  })
  assert.equal(next.revision, project.revision + 1)
  await call('plan_board_layout', input, 409)
  await call(
    'move_pages',
    { projectId: project.id, expectedRevision: plan.revision, positions: plan.positions },
    409
  )

  const grouped = await call('save_sequence', {
    projectId: next.id,
    expectedRevision: next.revision,
    name: 'Local group',
    order: ids.slice(0, 2)
  })
  for (const action of ['auto', 'left']) {
    const mixed = await call('plan_board_layout', {
      projectId: grouped.id,
      revision: grouped.revision,
      pageIds: [ids[0], ids[2]],
      action
    })
    assert.deepEqual(mixed.positions, [])
  }
})
