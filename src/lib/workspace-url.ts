export const DEFAULT_WORKSPACE = 'default'
export const WORKSPACE_HEADER = 'X-OpenPacket-Workspace'
export const SELECTION_HEADER = 'X-OpenPacket-Selection'
export const CONVERSATION_HEADER = 'X-OpenPacket-Conversation'
export const SOURCE_HEADER = 'X-OpenPacket-Source'
export const conversationMismatch = {
  code: 'conversation_workspace_mismatch',
  message:
    'This conversation belongs to another workspace. Stop here. Use a separate chat for the selected workspace, or switch back to the original workspace. Do not copy prior chat content into a new workspace.'
}
export const workspacePattern =
  /^(?:default|[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/
export type Workspace = { id: string; name: string }

// Rejected requests can fail before a workspace is selected. Success must always identify its source.
export function matchesWorkspace(response: Pick<Response, 'headers' | 'ok'>, expected: string) {
  const actual = response.headers.get(WORKSPACE_HEADER)
  return actual === expected || (actual === null && !response.ok)
}

type UrlQuery = { searchParams: Pick<URLSearchParams, 'get'> }

export function workspaceFromUrl(url: UrlQuery) {
  return url.searchParams.get('workspace') ?? DEFAULT_WORKSPACE
}

// The gallery changes workspaces via full navigation. Keep outstanding work pinned to its document.
export const documentWorkspace =
  typeof window === 'undefined' ? DEFAULT_WORKSPACE : workspaceFromUrl(new URL(window.location.href))

export function workspaceUrl(path: string, workspaceId = documentWorkspace) {
  const url = new URL(path, 'http://localhost')
  if (workspaceId === DEFAULT_WORKSPACE) {
    if (!url.searchParams.has('workspace')) return path
    url.searchParams.delete('workspace')
  } else url.searchParams.set('workspace', workspaceId)
  return url.pathname + url.search + url.hash
}

// Carry the selected tool catalog through page navigation only. API URLs stay independent of UI mode.
export function workspacePageUrl(path: string, current: UrlQuery, workspaceId = workspaceFromUrl(current)) {
  const scoped = workspaceUrl(path, workspaceId)
  const mode = current.searchParams.get('tools')
  if (mode !== 'compact' && mode !== 'direct') return scoped
  const target = new URL(scoped, 'http://localhost')
  target.searchParams.set('tools', mode)
  return target.pathname + target.search + target.hash
}
