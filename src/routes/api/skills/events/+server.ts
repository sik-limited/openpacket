import { ensureSkillRoot } from '#lib/server/domains/authoring-skills/catalog.ts'
import { watchSkills } from '#lib/server/domains/authoring-skills/changes.ts'
import { eventStream } from '#lib/server/event-stream.ts'
import type { RequestHandler } from './$types'

export const GET: RequestHandler = ({ request }) => {
  const root = ensureSkillRoot()
  return eventStream(request.signal, (send, close) => {
    const notify = () => send('changed')
    const unsubscribe = watchSkills(root, notify, close)
    notify()
    return unsubscribe
  })
}
