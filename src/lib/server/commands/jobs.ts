import { workspaceLocal } from '../workspace.ts'
import { randomUUID } from 'node:crypto'
import type { RuntimeCommand, Task } from '../../commands/runtime'
import type { Profile } from '../../tools'
import { readProject } from '../db'
import { withOperation } from '../operation'
import { checkProjects } from './access'
import { OperationError } from './errors'
import { editorContext } from './live'

type Status = 'queued' | 'running' | 'completed' | 'cancelled' | 'failed'
type Job = {
  jobId: string
  projectId: string
  revision: number
  name: Task['name']
  status: Status
  progress: { stage: string; completed: number; total: number }
  result?: unknown
  error?: { message: string; details?: unknown }
  expires?: number
}
type Entry = { job: Job; controller: AbortController; profile: Profile }
const jobs = workspaceLocal(() => new Map<string, Entry>())
const ttl = 600_000

function snapshot({ job }: Entry) {
  if (job.status === 'completed' && job.revision !== readProject(job.projectId).revision)
    return { ...job, result: undefined, stale: true }
  return { ...job }
}

async function run(entry: Entry, execute: () => Promise<unknown>) {
  const { job, controller } = entry
  const { signal } = controller
  try {
    signal.throwIfAborted()
    job.status = 'running'
    const progress = (stage: string, completed: number, total: number) => {
      job.progress = { stage, completed, total }
    }
    progress('starting', 0, 1)
    const result = await withOperation({ signal, progress }, execute)
    signal.throwIfAborted()
    job.result = result
    job.status = 'completed'
    progress('completed', 1, 1)
  } catch (error) {
    if (signal.aborted) job.status = 'cancelled'
    else {
      job.status = 'failed'
      job.error = {
        message: error instanceof Error ? error.message : String(error),
        details: error instanceof OperationError ? error.details : undefined
      }
    }
    job.progress.stage = job.status
  } finally {
    job.expires = Date.now() + ttl
    setTimeout(() => jobs().delete(job.jobId), ttl).unref()
  }
}

export function runRuntime(cmd: RuntimeCommand, profile: Profile, execute: (task: Task) => Promise<unknown>) {
  if (cmd.name === 'get_editor_context') return editorContext(profile, cmd.args)
  if (cmd.name === 'start_job') {
    const { task } = cmd.args
    checkProjects(profile, task.args)
    const { projectId } = task.args
    const revision = readProject(projectId).revision
    if (jobs().size >= 128 || [...jobs().values()].filter(({ job }) => !job.expires).length >= 8)
      throw new OperationError(429, 'Background job capacity reached')
    const job: Job = {
      jobId: randomUUID(),
      projectId,
      revision,
      name: task.name,
      status: 'queued',
      progress: { stage: 'queued', completed: 0, total: 1 }
    }
    const entry = { job, profile, controller: new AbortController() }
    jobs().set(job.jobId, entry)
    setImmediate(() => void run(entry, () => execute(task)))
    return snapshot(entry)
  }
  const entry = jobs().get(cmd.args.jobId)
  if (!entry || entry.profile !== profile || entry.job.projectId !== cmd.args.projectId)
    throw new OperationError(404, 'Unknown or expired job')
  if (cmd.name === 'cancel_job' && !entry.job.expires) {
    entry.controller.abort()
    entry.job.status = 'cancelled'
    entry.job.progress.stage = 'cancelled'
  }
  return snapshot(entry)
}
