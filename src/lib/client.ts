import {
  DEFAULT_WORKSPACE,
  conversationMismatch,
  documentWorkspace,
  matchesWorkspace,
  SOURCE_HEADER,
  WORKSPACE_HEADER,
  workspacePattern,
  workspacePageUrl,
  workspaceUrl,
  type Workspace
} from './workspace-url.ts'
import type { ScheduledProject, Summary } from './types.ts'
import { m } from '#lib/paraglide/messages.js'
import type { Card, Project } from './types'
import { registerWebMcpTools } from './karma/register'
import { commandData, CommandError, httpError } from './commands/response.ts'
import type { Mode, Name } from './tools'
import type { EditorState } from './commands/runtime'

const tabKey =
  documentWorkspace === DEFAULT_WORKSPACE ? 'openpacket.tab' : 'openpacket.tab.' + documentWorkspace
const tabId = typeof window === 'undefined' ? '' : crypto.randomUUID()
const tabNamePattern = /^openpacket-tab:[a-f0-9-]{36}$/
const sessionPattern = /^[a-f0-9]{64}$/
let sequence = 0
let pairing: Promise<void> | undefined

type TabAccess = { session: string; expires: number }
const tabEvents = new EventTarget()
let expired = false

function tabSession(value: unknown): value is TabAccess {
  return (
    value !== null &&
    typeof value === 'object' &&
    'session' in value &&
    typeof value.session === 'string' &&
    sessionPattern.test(value.session) &&
    'expires' in value &&
    typeof value.expires === 'number' &&
    Number.isSafeInteger(value.expires)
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
    throw new CommandError({
      code: 'conversation_unavailable',
      message: 'Tab storage is required to isolate WebMCP conversations.'
    })
  }
  if (bound !== null && bound !== documentWorkspace) {
    throw new CommandError({
      code: conversationMismatch.code,
      message:
        'This tab has already used WebMCP in another workspace. Open the selected workspace in a separate tab and use its own chat.'
    })
  }
}

function tabAccess(): TabAccess | null {
  try {
    const raw = sessionStorage.getItem(tabKey)
    if (!raw) return null
    const access: unknown = JSON.parse(raw)
    // An opener can copy sessionStorage into a new window. Its window name is separate.
    if (
      tabSession(access) &&
      'tab' in access &&
      tabNamePattern.test(window.name) &&
      access.tab === window.name
    ) {
      if (access.expires > Date.now()) return access
      expired = true
    }
    sessionStorage.removeItem(tabKey)
  } catch {
    // Storage can be disabled by the browser.
  }
  return null
}

function expireSession(session: string) {
  // A delayed rejection for a previous credential must not clear a newer pairing.
  if (tabAccess()?.session !== session) return
  expired = true
  sessionStorage.removeItem(tabKey)
  tabEvents.dispatchEvent(new Event('change'))
}

async function request(path: string, init: RequestInit = {}, expectedSession?: string | null) {
  const access = tabAccess()
  if (expectedSession !== undefined && expectedSession !== (access?.session ?? null)) {
    tabEvents.dispatchEvent(new Event('change'))
    throw new CommandError({
      code: 'tab_session_expired',
      message: 'Tab session changed. Check the refreshed tool list and pair again if necessary.'
    })
  }
  const headers = new Headers(init.headers)
  if (access) headers.set('Authorization', 'Tab ' + access.session)
  headers.set(WORKSPACE_HEADER, documentWorkspace)
  const res = await fetch(workspaceUrl('/api/' + path), { ...init, headers, redirect: 'error' })
  if (!matchesWorkspace(res, documentWorkspace)) {
    await res.body?.cancel().catch(() => {})
    throw new CommandError({ code: 'workspace_mismatch', message: m.app_request_failed() })
  }
  if (!res.ok) {
    const error = await httpError(res, m.app_request_failed())
    if (access && error.status === 403 && error.code === 'tab_session_expired') expireSession(access.session)
    throw error
  }
  return res
}

export function api<T>(
  name: Name,
  args: Record<string, unknown> = {},
  previews = false,
  signal?: AbortSignal
) {
  return invoke<T>(name, args, { source: 'editor', previews, signal })
}

type Caller =
  | { source: 'editor'; previews: boolean; signal?: AbortSignal }
  | { source: 'webmcp'; session: string | null; signal: AbortSignal }

async function invoke<T>(name: string, args: Record<string, unknown>, caller: Caller): Promise<T> {
  const res = await request(
    'execute',
    {
      method: 'POST',
      signal: caller.signal,
      credentials: caller.source === 'webmcp' ? 'omit' : 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        [SOURCE_HEADER]: caller.source,
        ...(caller.source === 'editor' && caller.previews ? { 'X-Editor-Previews': '1' } : {})
      },
      body: JSON.stringify({ name, args })
    },
    caller.source === 'webmcp' ? caller.session : undefined
  )
  return commandData<T>(res)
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

export async function getWorkspaceCatalog(): Promise<{
  currentId: string
  selectedId: string
  workspaces: Workspace[]
}> {
  return (await request('workspace?catalog=1')).json()
}

export async function withWorkspaceSession<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation()
  } catch (error) {
    if (
      !(error instanceof CommandError) ||
      error.status !== 403 ||
      error.code === 'tab_session_expired' ||
      tabAccess()
    )
      throw error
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
  const target = new URL(workspacePageUrl('/', new URL(location.href), id), location.origin)
  const navigate = id !== documentWorkspace
  if (navigate && tabAccess()) {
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
  if (!tabSession(access) || access.expires <= Date.now()) throw Error(m.app_request_failed())
  sessionStorage.setItem(tabKey, JSON.stringify({ ...access, tab: tabIdentity() }))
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

export async function registerTools(signal: AbortSignal, mode: Mode) {
  // Following a fresh pairing link on the same gallery URL only changes its fragment.
  // Consume the one-use fragment even if the ticket has already expired.
  function pairFromHash() {
    const ticket = location.hash.match(/^#openpacket-pair=([a-f0-9]{64})$/)?.[1]
    if (!ticket || pairing) return pairing
    history.replaceState(history.state, '', location.pathname + location.search)
    pairing = pairTab(ticket).finally(() => (pairing = undefined))
    return pairing
  }
  window.addEventListener(
    'hashchange',
    () => {
      void pairFromHash()?.catch(() => console.warn('OpenPacket pairing failed. Open a new pairing link.'))
    },
    { signal }
  )
  const pending = pairFromHash()
  if (pending) {
    try {
      return await pending
    } catch {
      console.warn('OpenPacket pairing failed. Open a new pairing link.')
    }
  }

  const refresh = async () => {
    if (signal.aborted) return
    const access = tabAccess()
    const session = access?.session ?? null
    await registerWebMcpTools(
      signal,
      async (catalog) => {
        // Timers are throttled in background tabs. Recheck on resume and at dispatch too.
        const reconcile = () => {
          if ((tabAccess()?.session ?? null) !== session) reload()
        }
        if (access) {
          const timer = setTimeout(reconcile, Math.max(0, access.expires - Date.now()))
          catalog.addEventListener('abort', () => clearTimeout(timer), { once: true })
        }
        tabEvents.addEventListener('change', reconcile, { signal: catalog })
        window.addEventListener('pageshow', reconcile, { signal: catalog })
        document.addEventListener('visibilitychange', reconcile, { signal: catalog })
        const response = await request(
          'commands?mode=' + mode,
          {
            signal: AbortSignal.any([catalog, AbortSignal.timeout(15000)]),
            credentials: 'omit'
          },
          session
        )
        return response.json()
      },
      (name, args, call) => {
        guardWebConversation()
        return invoke(name, editorTabArgs(name, args), { source: 'webmcp', signal: call, session })
      },
      { mode, session: access ? 'paired' : expired ? 'expired' : 'unpaired', refresh }
    )
  }
  const reload = () => void refresh().catch(() => console.warn('WebMCP catalog refresh failed'))
  return refresh()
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
