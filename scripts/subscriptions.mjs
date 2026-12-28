import {
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
  SubscribeRequestSchema,
  UnsubscribeRequestSchema,
  ListResourceTemplatesRequestSchema
} from '@modelcontextprotocol/sdk/types.js'
import { conversationMismatch } from '../src/lib/workspace-url.ts'
import { watch, watchGallery } from './workspace-events.mjs'

const galleryUri = 'openpacket://workspace'
const baseUri = (client) => 'openpacket://workspaces/' + client.id
const skillUri = (client) => baseUri(client) + '/skills'
const projectUri = (client, id) => baseUri(client) + '/projects/' + encodeURIComponent(id)
function target(client, uri) {
  if (client.selection && uri === galleryUri) return { kind: 'workspace' }
  if (uri === skillUri(client)) return { kind: 'skills' }
  const prefix = baseUri(client) + '/projects/'
  if (!uri.startsWith(prefix)) throw Error('Unknown resource or workspace')
  const projectId = uri.slice(prefix.length)
  if (!/^[a-zA-Z0-9_-]+$/.test(projectId)) throw Error('Unknown resource')
  return { kind: 'project', projectId }
}

function read(client, resource) {
  if (resource.kind === 'workspace') return client.execute('get_workspace')
  if (resource.kind === 'skills') return client.execute('list_skill_files')
  return client.execute('get_editor_context', { projectId: resource.projectId })
}

export function registerSubscriptions(server, initial, conversations) {
  const open = new Map()
  const galleryResources = initial.selection
    ? [
        {
          uri: galleryUri,
          name: 'Active gallery workspace',
          mimeType: 'application/json',
          description:
            'A selection change requires the matching workspace chat. A resource refresh cannot unlock another conversation.'
        }
      ]
    : []
  const lifetime = new AbortController()
  let subscribed = false
  let selection = initial.selection
  if (selection) {
    server.oninitialized = () => {
      watchGallery(lifetime.signal, async (client) => {
        if (client.selection === selection) return
        selection = client.selection
        for (const [uri, entry] of open) {
          if (entry.selection === selection) continue
          entry.controller.abort()
          open.delete(uri)
        }
        await server.sendResourceListChanged()
        if (subscribed) await server.sendResourceUpdated({ uri: galleryUri })
      }).catch((error) => console.error('Gallery notifications stopped:', error.message))
    }
  }
  server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => ({ resourceTemplates: [] }))
  server.setRequestHandler(ListResourcesRequestSchema, async ({ params }) => {
    // A host may refresh resource discovery without passing a conversation ID.
    // Never expose titles or project IDs to an unbound or mismatched chat.
    try {
      const client = await conversations.connection(params?._meta)
      const { commands } = await client.execute('find_commands', { query: 'list_', limit: 100 })
      const allowed = new Set(commands.map((c) => c.name))
      const projects = allowed.has('list_projects') ? await client.execute('list_projects') : []
      const resources = projects.map(({ id, title }) => ({
        uri: projectUri(client, id),
        name: title,
        mimeType: 'application/json',
        description:
          'Live editor selection, unsaved changes and project revision. Subscribe and read again before editing.'
      }))
      if (allowed.has('list_skill_files'))
        resources.push({ uri: skillUri(client), name: 'Writing skills', mimeType: 'application/json' })
      return { resources: [...resources, ...galleryResources] }
    } catch (error) {
      if (error.failure?.code !== conversationMismatch.code) throw error
      return { resources: galleryResources }
    }
  })
  server.setRequestHandler(ReadResourceRequestSchema, async ({ params: { uri, _meta } }) => {
    const client = await conversations.connection(_meta)
    const resource = target(client, uri)
    const data = await read(client, resource)
    return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data) }] }
  })
  server.setRequestHandler(SubscribeRequestSchema, async ({ params: { uri, _meta } }) => {
    const client = await conversations.connection(_meta)
    const resource = target(client, uri)
    if (resource.kind === 'workspace') {
      subscribed = true
      return {}
    }
    await read(client, resource)
    const previous = open.get(uri)
    if (previous && previous.selection === client.selection) return {}
    previous?.controller.abort()
    const controller = new AbortController()
    open.set(uri, { controller, selection: client.selection })
    await new Promise((resolve, reject) => {
      watch(
        client,
        resource.projectId,
        controller.signal,
        () => server.sendResourceUpdated({ uri }),
        resolve,
        resource.kind
      )
        .catch(reject)
        .finally(() => {
          if (open.get(uri)?.controller === controller) open.delete(uri)
          resolve()
        })
    })
    return {}
  })
  server.setRequestHandler(UnsubscribeRequestSchema, async ({ params: { uri, _meta } }) => {
    if (uri === galleryUri && initial.selection) {
      subscribed = false
      return {}
    }
    if (!open.has(uri)) target(await conversations.connection(_meta), uri)
    open.get(uri)?.controller.abort()
    open.delete(uri)
    return {}
  })
  server.onclose = () => {
    lifetime.abort()
    for (const { controller } of open.values()) controller.abort()
    open.clear()
  }
}
