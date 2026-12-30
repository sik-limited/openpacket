import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Feedback, MemoryChange, MemoryView, Pattern } from '../../../commands/authoring-memory'
import type { EditorEdit } from '../../../commands/editor'
import type { Project } from '../../../types'
import { Conflict, OperationError } from '../../commands/errors'

type Observation = {
  pageId: string
  version: number
  feature: string
  value: string
  baseline?: number
}
type State = Pick<MemoryView, 'enabled' | 'version' | 'feedback'> & { observations: Observation[] }
type Patch = Extract<EditorEdit, { name: 'patch_page' }>['args']

// Kept outside project snapshots, exports, public search and undo. A forgotten rule stays forgotten.
export function initializeAuthoringMemory(sql: DatabaseSync) {
  sql.exec('CREATE TABLE IF NOT EXISTS authoring_memory(project TEXT PRIMARY KEY, data TEXT NOT NULL)')
}
export function loadMemory(sql: DatabaseSync, project: string): State {
  const row = sql.prepare('SELECT data FROM authoring_memory WHERE project=?').get(project)
  return row ? JSON.parse(String(row.data)) : { enabled: true, version: 0, feedback: [], observations: [] }
}
function persist(sql: DatabaseSync, project: string, state: State) {
  state.version++
  sql.prepare('INSERT OR REPLACE INTO authoring_memory VALUES(?,?)').run(project, JSON.stringify(state))
}
export const topic = (key: string) => key.normalize('NFC').toLowerCase()

function remember(state: State, input: Feedback, target?: string) {
  const pageId = input.scope === 'page' ? target : undefined
  if (input.scope === 'page' && !pageId) throw new OperationError(400, 'Page feedback requires a page ID')
  const key = input.key
  const previous = state.feedback.find((f) => f.pageId === pageId && topic(f.key) === topic(key))
  state.feedback = [
    {
      key,
      pageId,
      text: input.text,
      id: previous?.id ?? randomUUID(),
      confirmations: previous?.text === input.text ? previous.confirmations + 1 : 1
    },
    ...state.feedback.filter((f) => f !== previous)
  ].slice(0, 100)
}

export function memoryView(project: Project, state: State): MemoryView {
  const pages = new Map(project.pages.filter((p) => !p.archived).map((p) => [p.id, p.version]))
  const active = state.observations.filter((o) => (pages.get(o.pageId) ?? 0) >= o.version)
  const learned: Pattern[] = []
  for (const feature of new Set(active.map((o) => o.feature))) {
    if (feature === 'example') continue
    // One vote per slide, in recency order. Reversals weaken a pattern before replacing it.
    const samples = active.filter((o) => o.feature === feature).slice(0, 12)
    const votes = new Map<string, number>()
    let total = 0
    for (const [i, sample] of samples.entries()) {
      const weight = Math.pow(0.8, i)
      total += weight
      votes.set(sample.value, (votes.get(sample.value) ?? 0) + weight)
    }
    for (const [value, score] of votes) {
      const support = samples.filter((o) => o.value === value).length
      if (support >= 2 && score >= total * 0.65)
        learned.push({ feature, value, support, samples: samples.length })
    }
  }
  return {
    version: state.version,
    enabled: state.enabled,
    feedback: state.feedback,
    learned,
    observedPages: new Set(active.map((o) => o.pageId)).size
  }
}

export function updateMemory(sql: DatabaseSync, project: Project, expected: number, change: MemoryChange) {
  const state = loadMemory(sql, project.id)
  if (state.version !== expected) throw new Conflict('Memory changed. Reload the current preferences.')
  switch (change.action) {
    case 'enable':
      state.enabled = change.enabled
      break
    case 'forget':
      state.feedback = state.feedback.filter((f) => f.id !== change.id)
      break
    case 'reset_learning':
      state.observations = []
      break
    case 'remember':
      if (change.pageId && !project.pages.some((p) => p.id === change.pageId && !p.archived))
        throw new OperationError(404, 'Unknown slide ID')
      remember(state, change.feedback, change.pageId)
      break
  }
  persist(sql, project.id, state)
  return memoryView(project, state)
}

const styleFeatures = new Set([
  'font-size',
  'font-weight',
  'text-align',
  'line-height',
  'letter-spacing',
  'color'
])
function observe(sql: DatabaseSync, state: State, patch: Patch, before: number, version: number) {
  const pageId = patch.pageId
  function record(feature: string, value?: string, baseline?: number) {
    state.observations = state.observations.filter((o) => o.pageId !== pageId || o.feature !== feature)
    if (value) state.observations.unshift({ pageId, version, feature, value, baseline })
  }
  // Retain a pointer for exact wording examples, only while that edit is still current.
  const changed = sql
    .prepare(
      `SELECT
    json_extract(a.wiki,'$.body') <> json_extract(b.wiki,'$.body') OR
    json_extract(a.wiki,'$.title') <> json_extract(b.wiki,'$.title') AS changed
    FROM versions a, versions b WHERE a.version=? AND b.version=?`
    )
    .get(before, version)
  if (changed?.changed) record('example', 'edited')
  // Compare aggregate lengths only. Never copy the slide, notes or arbitrary CSS into a rule.
  const read = sql.prepare(
    "SELECT length(trim(json_extract(wiki,'$.title'))) AS title, length(trim(json_extract(wiki,'$.body'))) AS body FROM versions WHERE version=?"
  )
  const prev = read.get(before)!,
    next = read.get(version)!
  for (const field of ['title', 'body']) {
    const feature = field + '-length'
    if (prev[field] === next[field]) continue
    const last = state.observations.find((o) => o.feature === feature && o.pageId === pageId)
    const baseline = last?.version === before ? last.baseline! : Number(prev[field])
    const length = Number(next[field])
    const significant =
      baseline >= 6 && length > 0 && Math.abs(length - baseline) >= Math.max(3, baseline * 0.2)
    record(feature, significant ? (length < baseline ? 'shorter' : 'longer') : undefined, baseline)
  }
  for (const op of patch.operations ?? []) {
    if (op.op !== 'set_style') continue
    for (const [feature, value] of Object.entries(op.style)) {
      if (!styleFeatures.has(feature)) continue
      record(
        feature,
        value &&
          /^(?:#[\da-f]{3,8}|-?\d+(?:\.\d+)?(?:px|em|rem|%)?|bold|normal|left|center|right|start|end)$/i.test(
            value
          )
          ? value
          : undefined
      )
    }
  }
  state.observations.length = Math.min(state.observations.length, 256)
}

// Called inside the same receipt transaction as the content edit. Only direct editor corrections
// produce implicit votes. An agent must never train on its own output.
export function learnFromEdit(sql: DatabaseSync, projectId: string, patch: Patch, before: number, version: number) {
  const state = loadMemory(sql, projectId)
  if (!state.enabled || before === version) return
  const previous = JSON.stringify(state.observations)
  observe(sql, state, patch, before, version)
  if (JSON.stringify(state.observations) !== previous) persist(sql, projectId, state)
}
