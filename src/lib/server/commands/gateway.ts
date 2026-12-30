import { withOperation } from '../operation'
import { runtimeTools, type RuntimeCommand } from '../../commands/runtime'
import { runRuntime } from './jobs'
import { editorContext } from './live'
import { m } from '#lib/paraglide/messages.js'
import { json, type RequestEvent } from '@sveltejs/kit'
import { z } from 'zod'
import {
  allowed,
  describeCommand,
  descriptors,
  discovery,
  effect,
  findCommands,
  invocation,
  options,
  tools,
  type Name,
  type Profile
} from '../../tools'
import { editorTools, type EditorCommand } from '../../commands/editor'
import { memoryTools, type MemoryCommand } from '../../commands/memory'
import { resultSchema } from '../../commands/results'
import type { FeatureCommand } from '../../commands/features'
import { run, previewEdit, type Caller } from './editor'
import { executeMemory } from '../domains/memory/commands'
import { executeFeature } from './features'
import { editorProject } from '../editor-previews'
import type { Project } from '../../types'
import { allowedProjects, checkProjects, profileFor, editSource } from './access'
import { failure, OperationError } from './errors'

const headers = { 'Cache-Control': 'no-store' }

function requireCommand(name: string, profile: Profile): Name {
  if (!Object.hasOwn(tools, name))
    throw new OperationError(404, m.app_tool_unknown(), undefined, 'unknown_command')
  if (!allowed(name, profile, !!allowedProjects(profile)))
    throw new OperationError(403, 'Command access denied')
  return name
}

// Compile paths once, even for thousands of slides. An explicit parent selects its whole subtree.
type Selection = Map<string, Selection | true>

function selectFields(result: unknown, fields?: string[]) {
  if (!fields) return result
  const root: Selection = new Map()
  for (const path of fields) {
    const parts = path.split('.')
    let branch = root
    for (const [index, key] of parts.entries()) {
      const child = branch.get(key)
      if (child === true) break
      if (index === parts.length - 1) branch.set(key, true)
      else {
        const next: Selection = child ?? new Map()
        branch.set(key, next)
        branch = next
      }
    }
  }
  function project(value: unknown, selection: Selection): unknown {
    if (Array.isArray(value)) return value.map((row) => project(row, selection))
    if (!value || typeof value !== 'object') return undefined
    const output: Record<string, unknown> = {}
    for (const [key, child] of selection) {
      if (!Object.hasOwn(value, key)) continue
      const field = (value as Record<string, unknown>)[key]
      output[key] = child === true ? field : project(field, child)
    }
    return output
  }
  return project(result, root)
}

function controls(...sources: z.infer<typeof options>[]) {
  const merged: Record<string, unknown> = {}
  for (const source of sources) {
    for (const key of ['requestId', 'dryRun', 'fields'] as const) {
      if (source[key] === undefined) continue
      if (key in merged && JSON.stringify(source[key]) !== JSON.stringify(merged[key]))
        throw new OperationError(409, 'Conflicting command options')
      merged[key] = source[key]
    }
  }
  return options.parse(merged)
}

export async function execute(
  profile: Profile,
  input: z.infer<typeof invocation>,
  previews = false,
  caller: Caller = { source: 'api' }
) {
  if (input.name === 'find_commands')
    return findCommands(
      profile,
      discovery.find_commands.schema.parse(input.args ?? {}),
      !!allowedProjects(profile)
    )
  if (input.name === 'describe_command')
    return describeCommand(
      requireCommand(discovery.describe_command.schema.parse(input.args).name, profile),
      profile
    )
  const wrapper =
    input.name === 'read_portfolio' || input.name === 'change_portfolio' ? input.name : undefined
  const call = wrapper ? discovery[wrapper].schema.parse(input.args) : input
  const name = requireCommand(call.name, profile)
  if (name === 'update_authoring_memory' && caller.source !== 'editor')
    throw new OperationError(403, 'Only the editor can change memory. Use Project settings → Memory.')
  const tool = tools[name]
  if (wrapper && discovery[wrapper].mutate !== tool.mutate)
    throw new OperationError(400, 'Command effect does not match the selected tool')
  const { _options, ...values } = call.args ?? {}
  const args = tool.schema.parse(values)
  const control = controls(input, call, options.parse(_options === undefined ? {} : _options))
  const capabilities = effect(name)
  if (control.requestId && !capabilities.requestId)
    throw new OperationError(400, 'This command does not support request IDs')
  if (profile === 'public' && 'scope' in args && args.scope === 'editor')
    throw new OperationError(403, 'Editor access required')
  checkProjects(profile, args)
  const cmd = { name, args }
  if (control.dryRun) {
    if (!capabilities.dryRun) throw new OperationError(400, 'This command does not support a preview')
    return selectFields(previewEdit(cmd as EditorCommand), control.fields)
  }
  let result: unknown
  if (Object.hasOwn(editorTools, name)) {
    try {
      result = run(cmd as EditorCommand, profile, control.requestId, caller, control.fields)
    } catch (error) {
      if (
        error instanceof OperationError &&
        error.status === 409 &&
        'expectedRevision' in args &&
        'projectId' in args
      ) {
        const currentRevision = (error.details as { currentRevision?: number } | undefined)?.currentRevision
        if (currentRevision && currentRevision > args.expectedRevision) {
          const { changes, lastChange } = editorContext(profile, {
            projectId: args.projectId,
            sinceRevision: args.expectedRevision
          }, false)
          error.details = {
            ...(error.details as object),
            changes,
            lastChange,
            action:
              'Re-read the current source and preserve user edits. Do not replay a stale patch against the new revision.'
          }
        }
      }
      throw error
    }
  } else if (Object.hasOwn(runtimeTools, name))
    result = runRuntime(cmd as RuntimeCommand, profile, (task) => execute(profile, task))
  else if (Object.hasOwn(memoryTools, name)) result = await executeMemory(cmd as MemoryCommand)
  else result = await executeFeature(cmd as FeatureCommand, profile, control.requestId)

  const permitted = allowedProjects(profile)
  if (name === 'list_projects' && permitted && Array.isArray(result))
    result = result.filter((project) => permitted.has(project.id))
  if (!resultSchema(name).safeParse(result).success)
    throw new OperationError(500, 'Invalid result returned by ' + name)
  if (previews && result && typeof result === 'object' && 'slideGroups' in result && 'pages' in result)
    result = editorProject(result as Project)
  return selectFields(result, control.fields)
}

export async function handleCommand(event: RequestEvent) {
  try {
    const profile = profileFor(event.request)
    const call = invocation.parse(await event.request.json())
    const { headers: requestHeaders, signal } = event.request
    const source = editSource(event.request)
    const data = await withOperation({ signal }, () =>
      execute(profile, call, requestHeaders.has('X-Editor-Previews'), { source })
    )
    return json({ ok: true, data }, { headers })
  } catch (error) {
    return failure(error)
  }
}

export function catalog(event: RequestEvent, command?: string) {
  try {
    const profile = profileFor(event.request)
    if (command) return json(describeCommand(requireCommand(command, profile), profile), { headers })
    const query = event.url.searchParams
    if (query.has('mode')) {
      const mode = z.enum(['direct', 'compact']).parse(query.get('mode'))
      return json({ tools: descriptors(mode, profile, !!allowedProjects(profile)) }, { headers })
    }
    return json(
      findCommands(
        profile,
        discovery.find_commands.schema.parse({
          query: query.get('q') ?? '',
          offset: Number(query.get('offset') ?? 0),
          limit: Number(query.get('limit') ?? 20)
        }),
        !!allowedProjects(profile)
      ),
      { headers }
    )
  } catch (error) {
    return failure(error)
  }
}
