import { DEFAULT_WORKSPACE, SOURCE_HEADER } from '../../workspace-url.ts'
import { workspaceLocal, workspaceId, lookupWorkspace, withWorkspace } from '../workspace.ts'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { Profile } from '../../tools'
import { OperationError } from './errors'

// Vite can reload this module while the local browser is still using its cookie.
const localSessionKey = Symbol.for('openpacket.local-editor-session')
const localSessionStore = globalThis as typeof globalThis & { [localSessionKey]?: string }
const localSession = localSessionStore[localSessionKey] ??= randomBytes(32).toString('hex')

export function localEditorSession() {
  return process.env.OPENPACKET_ADMIN_TOKEN || process.env.OPENPACKET_EDITOR_TOKEN ? undefined : localSession
}

const tickets = workspaceLocal(() => new Map<string, Profile>())
const sessions = workspaceLocal(() => new Map<string, Profile>())
function issue(store: Map<string, Profile>, profile: Profile, ms: number) {
  const key = randomBytes(32).toString('hex')
  store.set(key, profile)
  setTimeout(() => store.delete(key), ms).unref()
  return key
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
  const session = auth.startsWith('Tab ') && sessions().get(auth.slice(4))
  if (session) return session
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
const viewers = workspaceLocal(() => new Map<string, Profile>())
export function viewerCookie() {
  return workspaceId() === DEFAULT_WORKSPACE ? 'openpacket.viewer' : 'openpacket.viewer.' + workspaceId()
}
export function pageProfile(session?: string): Profile {
  if (localEditorSession()) return 'management'
  return (session && viewers().get(session)) || 'public'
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
    return withWorkspace(target, () => ({ ticket: issue(tickets(), 'management', 60000) }))
  }
  if (ticket !== undefined) {
    const profile = tickets().get(ticket)
    if (!profile) throw new OperationError(403, 'Expired or invalid pairing link')
    tickets().delete(ticket)
    const ttl = 30 * 60 * 1000
    return {
      session: issue(sessions(), profile, ttl),
      viewer: issue(viewers(), profile, ttl),
      expires: Date.now() + ttl
    }
  }
  if (!request.headers.get('authorization')?.startsWith('Bearer '))
    throw new OperationError(403, 'Bearer token required')
  return { ticket: issue(tickets(), profileFor(request), 60000) }
}

export function streamProfile(request: Request, viewer?: string): Profile {
  if (request.headers.has('authorization') || !viewer) return profileFor(request)
  return pageProfile(viewer)
}

/** Source metadata describes edits. Authentication and project access always use profileFor. */
export function editSource(request: Request) {
  const name = request.headers.get(SOURCE_HEADER)
  if (name === 'webmcp' || name === 'mcp' || name === 'cli') return name
  const auth = request.headers.get('authorization')
  if (
    name === 'editor' &&
    (auth?.startsWith('Tab ') || (!auth && localEditorSession() && profileFor(request) === 'management'))
  )
    return 'editor'
  return 'api'
}
