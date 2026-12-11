import {
  CONVERSATION_HEADER,
  DEFAULT_WORKSPACE,
  matchesWorkspace,
  SELECTION_HEADER,
  SOURCE_HEADER,
  WORKSPACE_HEADER,
  workspacePattern
} from '../src/lib/workspace-url.ts'
export const origin = new URL(process.env.OPENPACKET_URL || 'http://127.0.0.1:5412')
if (
  !['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname) ||
  !['http:', 'https:'].includes(origin.protocol) ||
  origin.username ||
  origin.password
)
  throw Error('OPENPACKET_URL must point to the local app')
const token = process.env.OPENPACKET_ADMIN_TOKEN || process.env.OPENPACKET_EDITOR_TOKEN
const urlWorkspaces = origin.searchParams.getAll('workspace')
if (urlWorkspaces.length > 1) throw Error('Duplicate workspace in OPENPACKET_URL')
const urlWorkspace = urlWorkspaces[0]
export function configuredWorkspace(override) {
  const id = override ?? process.env.OPENPACKET_WORKSPACE ?? urlWorkspace
  if (id === undefined) return
  if (!workspacePattern.test(id) || (urlWorkspace !== undefined && !workspacePattern.test(urlWorkspace)))
    throw Error('Invalid workspace ID')
  if (urlWorkspace !== undefined && id !== urlWorkspace)
    throw Error('Workspace in OPENPACKET_URL conflicts with the selected workspace')
  return id
}

// Bind an entire operation, including its file transfers, to a single selection.
export function clientFor({ id, selection = null }, conversation) {
  if (
    typeof id !== 'string' ||
    !workspacePattern.test(id) ||
    (selection !== null && (typeof selection !== 'string' || !/^[a-f0-9]{32}$/.test(selection)))
  )
    throw Error('Invalid workspace selection')
  async function request(path, options = {}) {
    const url = new URL('/api/' + path, origin)
    if (url.origin !== origin.origin || !url.pathname.startsWith('/api/')) throw Error('Invalid request path')
    const headers = new Headers(options.headers)
    headers.set(WORKSPACE_HEADER, id)
    if (conversation) headers.set(CONVERSATION_HEADER, conversation)
    if (selection) headers.set(SELECTION_HEADER, selection)
    headers.set(SOURCE_HEADER, process.argv[1]?.endsWith('/mcp.mjs') ? 'mcp' : 'cli')
    if (token) headers.set('Authorization', 'Bearer ' + token)
    let response
    try {
      response = await fetch(url, { ...options, headers, redirect: 'error' })
    } catch (error) {
      if (options.signal?.aborted) throw error
      throw Error('Cannot reach OpenPacket. Start the local app at ' + origin.origin)
    }
    if (!matchesWorkspace(response, id)) {
      await response.body?.cancel().catch(() => {})
      throw Object.assign(Error('Missing workspace header or server returned a different workspace'), {
        workspaceMismatch: true
      })
    }
    if (!response.ok) {
      const data = await response.json().catch(() => null)
      const failure = data?.error ?? { code: 'http_error', message: 'HTTP ' + response.status }
      throw Object.assign(Error(failure.message), { status: response.status, failure })
    }
    return response
  }
  async function execute(name, args = {}, options = {}, signal) {
    const response = await request('execute', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, args, ...options })
    })
    return (await response.json()).data
  }

  return { id, selection, conversation, request, execute }
}

export const gallery = clientFor({ id: DEFAULT_WORKSPACE })

export async function connect(override, signal, conversation) {
  const id = configuredWorkspace(override)
  if (id) return clientFor({ id }, conversation)
  const snapshot = await (await gallery.request('workspace', { signal })).json()
  if (
    !Object.hasOwn(snapshot, 'selection') ||
    (snapshot.selection === null && snapshot.id !== DEFAULT_WORKSPACE)
  )
    throw Error('Missing workspace selection')
  return clientFor(snapshot, conversation)
}
