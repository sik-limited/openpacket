import {
  CONVERSATION_HEADER,
  conversationMismatch,
  SELECTION_HEADER,
  WORKSPACE_HEADER
} from '#lib/workspace-url.ts'
import { building } from '$app/env'
import { bindConversation, gallerySelection, requestedWorkspace, withWorkspace } from '#lib/server/workspace.ts'
import {
  profileFor,
  streamProfile,
  allowedProjects,
  localEditorSession,
  viewerCookie
} from '#lib/server/commands/access.ts'
import { failure, OperationError } from '#lib/server/commands/errors.ts'
import { m } from '#lib/paraglide/messages.js'
import type { Handle } from '@sveltejs/kit/hooks'
import { paraglideMiddleware } from '#lib/paraglide/server.js'
import { getTextDirection } from '#lib/paraglide/runtime.js'
import { startProjectDeletionCleanup } from '#lib/server/project-deletions.ts'

export const init = () => {
  if (!building) startProjectDeletionCleanup()
}

export const handle: Handle = ({ event, resolve }) =>
  paraglideMiddleware(event.request, async ({ request: localizedRequest, locale }) => {
    const { url, request } = event
    // Match the route SvelteKit actually resolved, including percent-encoded URL segments.
    const route = event.route.id
    const api = route?.startsWith('/api/') || url.pathname.startsWith('/api/')
    const origin = request.headers.get('origin')
    const host = request.headers.get('host') ?? url.host
    if (
      !/^(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$/i.test(host) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      (origin && origin !== 'http://' + host && origin !== 'https://' + host && api) ||
      (api && request.headers.get('sec-fetch-site') === 'cross-site')
    )
      return new Response(m.app_local_only(), { status: 403 })
    const workspace = requestedWorkspace(url, request.headers)
    if (!workspace)
      return Response.json(
        { ok: false, error: { code: 'unknown_workspace', message: 'Unknown or conflicting workspace' } },
        { status: 404, headers: { 'Cache-Control': 'no-store' } }
      )
    const expected = request.headers.get(SELECTION_HEADER)
    if (expected !== null) {
      const current = gallerySelection()
      if (current.id !== workspace.id || current.selection !== expected) {
        return Response.json(
          {
            ok: false,
            error: {
              code: 'workspace_changed',
              message:
                'Gallery selection changed. Read get_workspace and the current source before continuing.'
            }
          },
          { status: 409, headers: { 'Cache-Control': 'no-store' } }
        )
      }
    }
    return withWorkspace(workspace, async () => {
      const local = localEditorSession()
      if (local && !api && event.cookies.get('openpacket.local') !== local)
        event.cookies.set('openpacket.local', local, {
          path: '/',
          httpOnly: true,
          sameSite: 'strict',
          secure: url.protocol === 'https:'
        })
      if (
        route === '/api/events' ||
        route === '/api/skills/events' ||
        route === '/api/assets/[hash]' ||
        route === '/api/thumb/[version]'
      ) {
        let profile
        try {
          profile = streamProfile(request, event.cookies.get(viewerCookie()))
        } catch {
          return new Response(null, { status: 403 })
        }
        if (profile === 'public' || (route === '/api/skills/events' && profile !== 'management'))
          return new Response(null, { status: 403 })
        const projects = allowedProjects(profile)
        const ids = url.searchParams.getAll(route === '/api/events' ? 'id' : 'projectId')
        if (ids.length > 1 || (ids.length && !ids[0].trim())) return new Response(null, { status: 400 })
        if (projects && (ids.length ? !projects.has(ids[0]) : route !== '/api/events'))
          return new Response(null, { status: 403 })
      }
      const contentType = request.headers.get('content-type') ?? ''
      const binaryUpload = route === '/api/files' && contentType === 'application/octet-stream'
      if (request.method === 'POST' && !contentType.startsWith('application/json') && !binaryUpload)
        return new Response(null, { status: 415 })
      // Transport metadata only. A command argument or a workspace read can never rebind a chat.
      const conversation = request.headers.get(CONVERSATION_HEADER)
      if (api && conversation !== null) {
        try {
          profileFor(request)
          if (!/^[0-9a-f]{64}$/.test(conversation))
            throw new OperationError(400, 'Invalid conversation fingerprint')
          if (!bindConversation(conversation))
            throw new OperationError(409, conversationMismatch.message, undefined, conversationMismatch.code)
        } catch (error) {
          return failure(error)
        }
      }
      const res = await resolve(
        { ...event, request: localizedRequest },
        {
          transformPageChunk: ({ html }) =>
            html.replace('%lang%', locale).replace('%dir%', getTextDirection(locale))
        }
      )
      if (api) {
        res.headers.set(WORKSPACE_HEADER, workspace.id)
        res.headers.append(
          'Vary',
          [WORKSPACE_HEADER, SELECTION_HEADER, CONVERSATION_HEADER, 'Authorization', 'Cookie'].join(', ')
        )
      }
      res.headers.set('X-Frame-Options', 'DENY')
      res.headers.set('Cross-Origin-Resource-Policy', 'same-origin')
      return res
    })
  })
