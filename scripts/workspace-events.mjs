import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import { clientFor, gallery } from './local-client.mjs'

async function stream(client, path, signal, onChange, connected, retry = false) {
  let ready = retry
  while (!signal.aborted) {
    try {
      const response = await client.request(path, { signal })
      const lines = createInterface({ input: Readable.fromWeb(response.body), crlfDelay: Infinity })
      if (!ready) {
        ready = true
        connected?.()
      }
      for await (const line of lines) {
        if (signal.aborted) return
        if (!line.startsWith('data:')) continue
        const data = line.slice(5).trim()
        await onChange(data === 'changed' ? { event: 'skills' } : JSON.parse(data))
      }
    } catch (error) {
      if (signal.aborted) return
      if (!ready || error.workspaceMismatch || (error.status >= 400 && error.status < 500)) throw error
    }
    await delay(1000, undefined, { signal }).catch(() => {})
  }
}

export function watch(
  client,
  projectId,
  signal,
  onChange,
  connected,
  kind = projectId === 'skills' ? 'skills' : 'project'
) {
  const path =
    kind === 'skills'
      ? 'skills/events'
      : 'events?editors=1' + (projectId ? '&id=' + encodeURIComponent(projectId) : '')
  return stream(client, path, signal, onChange, connected)
}

export function watchGallery(signal, onChange) {
  return stream(
    gallery,
    'workspace?watch=1',
    signal,
    (snapshot) => onChange(clientFor(snapshot)),
    undefined,
    true
  )
}

export async function watchSelected(initial, projectId, signal, onChange) {
  if (!initial.selection) return watch(initial, projectId, signal, onChange)
  const stop = new AbortController()
  const lifetime = AbortSignal.any([signal, stop.signal])
  let active, current, failure
  try {
    await watchGallery(lifetime, (client) => {
      if (client.selection === current?.selection) return
      active?.abort()
      // A CLI launched by an agent cannot follow a different workspace with the same chat history.
      if (initial.conversation && client.id !== initial.id) {
        onChange({ event: 'workspace_changed', action: 'use_separate_chat' })
        current = client
        return
      }
      if (client.selection !== (current ?? initial).selection)
        onChange({ event: 'workspace', workspaceId: client.id })
      current = client
      // A project ID always belongs to the workspace in which the watch started.
      if (projectId && projectId !== 'skills' && client.id !== initial.id) return
      active = new AbortController()
      const subscription = AbortSignal.any([lifetime, active.signal])
      watch(clientFor(client, initial.conversation), projectId, subscription, onChange).catch((error) => {
        if (subscription.aborted || error.failure?.code === 'workspace_changed') return
        failure = error
        stop.abort()
      })
    })
    if (failure) throw failure
  } finally {
    active?.abort()
  }
}
