import {
  DEFAULT_WORKSPACE,
  conversationMismatch,
  documentWorkspace,
  matchesWorkspace,
  SOURCE_HEADER,
  WORKSPACE_HEADER,
  workspacePattern,
  workspaceUrl,
  type Workspace
} from './workspace-url.ts'
import type { ScheduledProject, Summary } from './types.ts'
import { m } from '#lib/paraglide/messages.js'
import type { Card, Project } from './types'
import { registerWebMcpTools, WebMcpToolError, type WebMcpTool } from './karma/register'
import type { Name } from './tools'
import type { EditorState } from './commands/runtime'

const tabKey = documentWorkspace === DEFAULT_WORKSPACE ? 'openpacket.tab' : 'openpacket.tab.' + documentWorkspace
const tabId = typeof window === 'undefined' ? '' : crypto.randomUUID()
const tabNamePattern = /^openpacket-tab:[a-f0-9-]{36}$/
const sessionPattern = /^[a-f0-9]{64}$/
let sequence = 0
let pairing: Promise<void> | undefined

function tabSession(value: unknown): value is { session: string; expires: number } {
  return (
    value !== null &&
    typeof value === 'object' &&
    'session' in value &&
    typeof value.session === 'string' &&
    sessionPattern.test(value.session) &&
    'expires' in value &&
    typeof value.expires === 'number' &&
    Number.isFinite(value.expires) &&
    value.expires > Date.now()
  )
}

function tabIdentity() {
  if (!tabNamePattern.test(window.name)) window.name = 'openpacket-tab:' + crypto.randomUUID()
  return window.name
}

// WebMCP does not provide a reliable chat identifier. Keep tool access in this
// browsing context bound to one workspace across reloads and gallery navigation.
function guardWebConversation() {
  let bound: string | null
  try {
    const key = 'openpacket.webmcp.workspace.' + tabIdentity()
    bound = sessionStorage.getItem(key)
    if (bound === null) sessionStorage.setItem(key, documentWorkspace)
  } catch {
    throw new WebMcpToolError('conversation_unavailable', 'Tab storage is required to isolate WebMCP conversations.')
  }
  if (bound !== null && bound !== documentWorkspace) {
    throw new WebMcpToolError(
      conversationMismatch.code,
      'This tab has already used WebMCP in another workspace. Open the selected workspace in a separate tab and use its own chat.'
    )
  }
}

function credentials() {
  const headers = new Headers()
  try {
    const access: unknown = JSON.parse(sessionStorage.getItem(tabKey) ?? 'null')
    // An opener can copy sessionStorage into a new window. Its window name is separate.
    if (
      tabSession(access) &&
      'tab' in access &&
      tabNamePattern.test(window.name) &&
      access.tab === window.name
    )
      headers.set('Authorization', 'Tab ' + access.session)
    else sessionStorage.removeItem(tabKey)
  } catch {
    // Storage can be disabled by the browser.
  }
  return headers
}

async function request(path: string, init: RequestInit = {}) {
  const headers = credentials()
  new Headers(init.headers).forEach((value, key) => headers.set(key, value))
  headers.set(WORKSPACE_HEADER, documentWorkspace)
  const res = await fetch(workspaceUrl('/api/' + path), { ...init, headers, redirect: 'error' })
  if (!matchesWorkspace(res, documentWorkspace))
    throw Object.assign(new Error(m.app_request_failed()), { code: 'workspace_mismatch' })
  if (res.ok) return res
  const error = (await res.json().catch(() => null))?.error
  throw Object.assign(new Error(error?.message ?? m.app_request_failed()), {
    status: res.status,
    code: error?.code ?? 'http_error',
    details: error?.details
  })
}

export function api<T>(name: Name, args: Record<string, unknown> = {}, editor = false, signal?: AbortSignal) {
  return invoke<T>(name, args, editor, signal, 'same-origin')
}

async function invoke<T>(
  name: string,
  args: Record<string, unknown>,
  editor: boolean,
  signal: AbortSignal | undefined,
  credentials: RequestCredentials
): Promise<T> {
  const source = credentials === 'omit' ? 'webmcp' : 'editor'
  const res = await request('execute', {
    method: 'POST',
    signal,
    credentials,
    headers: {
      'Content-Type': 'application/json',
      [SOURCE_HEADER]: source,
      ...(editor ? { 'X-Editor-Previews': '1' } : {})
    },
    body: JSON.stringify({ name, args })
  })
  return (await res.json()).data
}

export function projectApi(name: Name, args: Record<string, unknown>) {
  return api<Project>(name, args, true)
}

export async function fetchAsset(projectId: string, hash: string, signal?: AbortSignal) {
  const response = await request('assets/' + hash + '?' + new URLSearchParams({ projectId }), { signal })
  return response.blob()
}

export async function uploadFile(file: Blob, signal?: AbortSignal): Promise<string> {
  const res = await request('files', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file
  })
  return (await res.json()).fileId
}

export async function downloadFile(fileId: string, signal?: AbortSignal): Promise<Blob> {
  return (await request('files/' + encodeURIComponent(fileId), { signal })).blob()
}

export async function removeSample(id: string, revision: number) {
  const query = new URLSearchParams({ revision: String(revision) })
  await request('samples/' + encodeURIComponent(id) + '?' + query, { method: 'DELETE' })
}

export async function listProjectDeletions(): Promise<ScheduledProject[]> {
  return (await request('project-deletions')).json()
}

export async function scheduleProjectDeletion(id: string, revision: number): Promise<ScheduledProject> {
  const response = await request('project-deletions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, revision })
  })
  return response.json()
}

export async function restoreProjectDeletion(id: string, revision: number): Promise<Summary> {
  const query = new URLSearchParams({ id, revision: String(revision) })
  const response = await request('project-deletions?' + query, { method: 'DELETE' })
  return response.json()
}

export async function getWorkspaceCatalog(): Promise<{ currentId: string; selectedId: string; workspaces: Workspace[] }> {
  return (await request('workspace?catalog=1')).json()
}

export async function withWorkspaceSession<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation()
  } catch (error) {
    if (!error || typeof error !== 'object' || !('status' in error) || error.status !== 403 ||
      credentials().has('Authorization')) throw error
    // A local page can restore its browser cookie after a development server restart.
    const session = await fetch(workspaceUrl('/', documentWorkspace), {
      method: 'HEAD',
      mode: 'same-origin',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error'
    })
    if (!session.ok) throw error
    return operation()
  }
}

export async function switchWorkspace(id: string) {
  if (!workspacePattern.test(id)) throw Error(m.app_request_failed())
  const target = new URL(workspaceUrl('/', id), location.origin)
  const mode = new URL(location.href).searchParams.get('tools')
  if (mode === 'compact' || mode === 'direct') target.searchParams.set('tools', mode)
  const navigate = id !== documentWorkspace
  if (navigate && credentials().has('Authorization')) {
    const response = await request('pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetId: id })
    })
    target.hash = 'openpacket-pair=' + (await response.json()).ticket
  }
  await request('workspace', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id })
  })
  if (navigate) location.assign(target.href)
}

async function pairTab(ticket: string) {
  const res = await request('pair', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticket })
  })
  const access: unknown = await res.json()
  if (!tabSession(access)) throw Error(m.app_request_failed())
  sessionStorage.setItem(tabKey, JSON.stringify({ ...access, tab: tabIdentity() }))
  history.replaceState(history.state, '', location.pathname + location.search)
  location.reload()
}

function editorTabArgs(name: string, args: Record<string, unknown>) {
  if (name === 'get_editor_context') return { ...args, tabId }
  if (name !== 'read_portfolio' || args.name !== 'get_editor_context') return args
  const inner = args.args
  // The gateway validates the wrapper. Keep malformed values intact so it can reject them.
  if (inner !== undefined && (inner === null || typeof inner !== 'object' || Array.isArray(inner))) {
    return args
  }
  return { ...args, args: { ...inner, tabId } }
}

export async function registerTools(signal: AbortSignal, mode: 'compact' | 'direct') {
  const ticket = location.hash.match(/^#openpacket-pair=([a-f0-9]{64})$/)?.[1]
  if (ticket) {
    pairing ??= pairTab(ticket).finally(() => (pairing = undefined))
    return pairing
  }
  if (!('modelContext' in document)) return
  const res = await request('commands?mode=' + mode, { signal, credentials: 'omit' })
  const { tools }: { tools: Omit<WebMcpTool, 'execute'>[] } = await res.json()
  if (signal.aborted) return
  const off = registerWebMcpTools(
    tools.map((tool) => ({
      ...tool,
      async execute(args, context) {
        try {
          const call = context.signal ? AbortSignal.any([signal, context.signal]) : signal
          call.throwIfAborted()
          guardWebConversation()
          return await invoke(tool.name, editorTabArgs(tool.name, args), false, call, 'omit')
        } catch (error) {
          if (error instanceof Error && 'code' in error)
            throw new WebMcpToolError(String(error.code), error.message, {
              details: 'details' in error ? error.details : undefined
            })
          throw error
        }
      }
    }))
  )
  signal.addEventListener('abort', off, { once: true })
}

export function shareEditor(projectId: string, state: EditorState | null) {
  return request('events', {
    method: 'POST',
    keepalive: state === null,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tabId, projectId, sequence: ++sequence, state })
  }).catch(() => undefined)
}

export function connect(id: string, refresh: (revision: number) => void, status?: (online: boolean) => void) {
  const source = new EventSource(workspaceUrl('/api/events' + (id ? '?id=' + encodeURIComponent(id) : '')))
  source.onmessage = (e) => {
    refresh(JSON.parse(e.data).revision)
    status?.(true)
  }
  source.onerror = () => status?.(false)
  return () => source.close()
}
export function thumb(
  version: number,
  scope: { projectId: string; revision: number; pageId?: string; workspaceId?: string }
) {
  const query = new URLSearchParams({ projectId: scope.projectId, revision: String(scope.revision) })
  if (scope.pageId) query.set('pageId', scope.pageId)
  return workspaceUrl('/api/thumb/' + version + '?' + query, scope.workspaceId)
}

export function editorThumb(project: Project, card: Card, workspaceId?: string) {
  return thumb(card.version, {
    workspaceId,
    projectId: project.id,
    revision: card.previewRevision ?? project.revision,
    pageId: card.previewKey ? card.id : undefined
  })
}
