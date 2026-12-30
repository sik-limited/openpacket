import { DEFAULT_WORKSPACE, SOURCE_HEADER } from '../../workspace-url.ts'
import { workspaceLocal, workspaceId, lookupWorkspace, withWorkspace } from '../workspace.ts'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { Profile } from '../../tools'
import { OperationError } from './errors.ts'

// Vite can reload this module while the local browser is still using its cookie.
const localSessionKey = Symbol.for('openpacket.local-editor-session')
const localSessionStore = globalThis as typeof globalThis & { [localSessionKey]?: string }
const localSession = (localSessionStore[localSessionKey] ??= randomBytes(32).toString('hex'))

export function localEditorSession() {
  return process.env.OPENPACKET_ADMIN_TOKEN || process.env.OPENPACKET_EDITOR_TOKEN ? undefined : localSession
}

type Grant = { profile: Profile; expires: number }
const grants = () => workspaceLocal(() => new Map<string, Grant>())
const tickets = grants()
const sessions = grants()
const viewers = grants()
function issue(store: Map<string, Grant>, profile: Profile, expires: number) {
  const key = randomBytes(32).toString('hex')
  store.set(key, { profile, expires })
  setTimeout(() => store.delete(key), expires - Date.now()).unref()
  return key
}

// Timers reclaim storage. A busy event loop must never extend a grant.
function active(store: Map<string, Grant>, key: string) {
  const grant = store.get(key)
  return grant && grant.expires > Date.now() ? grant.profile : undefined
}

function matches(auth: string, token: string | undefined) {
  if (!token) return false
  const expected = Buffer.from('Bearer ' + token)
  const actual = Buffer.from(auth)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

export function profileFor(request: Request): Profile {
  const auth = request.headers.get('authorization')
  const { OPENPACKET_ADMIN_TOKEN, OPENPACKET_EDITOR_TOKEN } = process.env
  if (!auth) {
    if (!localEditorSession()) return 'public'
    const cookies = request.headers.get('cookie')?.split(/;\s*/)
    return cookies?.includes('openpacket.local=' + localSession) ? 'management' : 'standard'
  }
  if (matches(auth, OPENPACKET_ADMIN_TOKEN)) return 'management'
  if (matches(auth, OPENPACKET_EDITOR_TOKEN)) return 'standard'
  if (auth.startsWith('Tab ')) {
    const session = active(sessions(), auth.slice(4))
    if (session) return session
    throw new OperationError(
      403,
      'Tab session expired or invalid. Open a new pairing link.',
      undefined,
      'tab_session_expired'
    )
  }
  throw new OperationError(403, 'Invalid credentials')
}

export function allowedProjects(profile: Profile) {
  const configured = process.env.OPENPACKET_EDITOR_PROJECTS
  if (profile === 'management' || configured === undefined) return
  return new Set(
    configured
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean)
  )
}

export function checkProjects(profile: Profile, args: Record<string, unknown>) {
  const permitted = allowedProjects(profile)
  if (!permitted) return
  for (const key of ['projectId', 'sourceProjectId', 'targetProjectId']) {
    const id = args[key]
    if (typeof id === 'string' && !permitted.has(id)) throw new OperationError(403, 'Project access denied')
  }
}

// A browser session for rendering pages, thumbnails and events is separate from tab command credentials.
export function viewerCookie() {
  return workspaceId() === DEFAULT_WORKSPACE ? 'openpacket.viewer' : 'openpacket.viewer.' + workspaceId()
}
export function pageProfile(session?: string): Profile {
  if (localEditorSession()) return 'management'
  return (session && active(viewers(), session)) || 'public'
}

export function pair(request: Request, ticket?: string, targetId?: string) {
  if (targetId !== undefined) {
    if (
      ticket !== undefined ||
      profileFor(request) !== 'management' ||
      !request.headers.get('authorization')?.startsWith('Tab ')
    )
      throw new OperationError(403, 'An active management tab is required')
    const target = lookupWorkspace(targetId)
    if (!target) throw new OperationError(404, 'Unknown workspace', undefined, 'unknown_workspace')
    return withWorkspace(target, () => ({ ticket: issue(tickets(), 'management', Date.now() + 60000) }))
  }
  if (ticket !== undefined) {
    const profile = active(tickets(), ticket)
    if (!profile) throw new OperationError(403, 'Expired or invalid pairing link')
    tickets().delete(ticket)
    const expires = Date.now() + 30 * 60 * 1000
    return {
      session: issue(sessions(), profile, expires),
      viewer: issue(viewers(), profile, expires),
      expires
    }
  }
  if (!request.headers.get('authorization')?.startsWith('Bearer '))
    throw new OperationError(403, 'Bearer token required')
  return { ticket: issue(tickets(), profileFor(request), Date.now() + 60000) }
}

export function streamProfile(request: Request, viewer?: string): Profile {
  if (request.headers.has('authorization') || !viewer) return profileFor(request)
  return pageProfile(viewer)
}

// Long-lived subscriptions must end with the grant that opened them, even if the tab pairs again.
export function streamExpiry(request: Request, viewer?: string) {
  const auth = request.headers.get('authorization')
  if (auth?.startsWith('Tab ')) return sessions().get(auth.slice(4))?.expires ?? 0
  if (!auth && viewer && !localEditorSession()) return viewers().get(viewer)?.expires ?? 0
}

/** Source metadata describes edits. Authentication and project access always use profileFor. */
export function editSource(request: Request) {
  const name = request.headers.get(SOURCE_HEADER)
  if (name === 'webmcp' || name === 'mcp' || name === 'cli') return name
  const auth = request.headers.get('authorization')
  if (name === 'editor') {
    if (!auth && localEditorSession() && profileFor(request) === 'management') return 'editor'
    // Tool invocations can share the tab grant but never send editor cookies.
    const prefix = viewerCookie() + '='
    const viewer = request.headers.get('cookie')?.split(/;\s*/).find(c => c.startsWith(prefix))?.slice(prefix.length)
    if (auth?.startsWith('Tab ') && viewer && active(viewers(), viewer)) return 'editor'
  }
  return 'api'
}
