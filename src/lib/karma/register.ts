import { CommandError } from '../commands/response.ts'
import type { descriptors, Mode } from '../tools.ts'

type Tool = ReturnType<typeof descriptors>[number]
type Execute = (name: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<unknown>
type ModelContext = {
  registerTool: (
    tool: Pick<Tool, 'name' | 'description' | 'inputSchema'> & {
      annotations: { readOnlyHint: boolean; consequentialHint: boolean; untrustedContentHint: boolean }
      execute: (input: unknown, options?: { signal?: AbortSignal }) => Promise<unknown>
    },
    options: { signal: AbortSignal }
  ) => void | Promise<void>
  waitForToolsUntil?: (ready: Promise<void>) => void
}

type Registration = {
  mode: Mode
  session: 'paired' | 'unpaired' | 'expired'
  refresh: () => Promise<void>
}
type Outcome = 'ok' | 'failed' | 'cancelled'
type Diagnostics = Pick<Registration, 'mode' | 'session'> & {
  state: 'unsupported' | 'loading' | 'registering' | 'ready' | 'partial' | 'failed'
  total: number
  registered: number
  failed: string[]
  catalogMs?: number
  registrationMs?: number
  lastCall?: { name: string; durationMs: number; outcome: Outcome }
}

const ACTIVE = Symbol.for('openpacket.webmcp.registration')
const validName = /^[A-Za-z0-9_.-]{1,128}$/
const elapsed = (start: number) => Math.round(performance.now() - start)

async function run(execute: Execute, name: string, input: unknown, signal: AbortSignal, status: Diagnostics) {
  const start = performance.now()
  let outcome: Outcome = 'failed'
  try {
    signal.throwIfAborted()
    if (!input || typeof input !== 'object' || Array.isArray(input))
      return { ok: false, error: { code: 'invalid_request', message: 'Expected a JSON object.' } }
    const result = await execute(name, input as Record<string, unknown>, signal)
    signal.throwIfAborted()
    outcome = 'ok'
    return result
  } catch (error) {
    // Expiry also tears down the old registration. Preserve the actionable error for its caller.
    if (error instanceof CommandError && error.code === 'tab_session_expired')
      return { ok: false, error: error.failure }
    if (signal.aborted) {
      outcome = 'cancelled'
      return {
        ok: false,
        error: {
          code: 'cancelled',
          message: 'Call cancelled. Check the current state before retrying a change.'
        }
      }
    }
    if (error instanceof CommandError) return { ok: false, error: error.failure }
    return { ok: false, error: { code: 'internal_error', message: 'The tool failed unexpectedly.' } }
  } finally {
    status.lastCall = { name, durationMs: elapsed(start), outcome }
  }
}

async function install(
  context: ModelContext,
  tools: Tool[],
  signal: AbortSignal,
  execute: Execute,
  status: Diagnostics
) {
  const names = new Set<string>()
  const registering = performance.now()
  async function register(tool: Tool) {
    const name = tool?.name
    try {
      if (typeof name !== 'string' || !validName.test(name) || names.has(name))
        throw Error('Invalid or duplicate tool name')
      names.add(name)
      const { description, inputSchema, annotations } = tool
      const consequentialHint =
        name === 'change_portfolio' ||
        ('destructiveHint' in annotations && annotations.destructiveHint === true)
      await context.registerTool(
        {
          name,
          description,
          inputSchema,
          annotations: {
            readOnlyHint: annotations.readOnlyHint,
            consequentialHint,
            untrustedContentHint: true
          },
          execute: (input, opts) =>
            run(execute, name, input, opts?.signal ? AbortSignal.any([signal, opts.signal]) : signal, status)
        },
        { signal }
      )
      if (!signal.aborted) status.registered++
    } catch {
      if (signal.aborted) return
      const label = typeof name === 'string' && validName.test(name) ? name : '(invalid)'
      status.failed.push(label)
      console.warn('WebMCP registration failed for', label)
    }
  }
  await Promise.all(tools.map(register))
  status.registrationMs = elapsed(registering)
  status.state = !status.registered ? 'failed' : status.failed.length ? 'partial' : 'ready'
}

/** The layout owns one catalog per document, including across hot reloads. */
export async function registerWebMcpTools(
  lifetime: AbortSignal,
  load: (signal: AbortSignal) => Promise<{ tools: Tool[] }>,
  execute: Execute,
  options?: Registration
) {
  if (typeof document === 'undefined' || lifetime.aborted) return
  const owner = document as Document & {
    [ACTIVE]?: AbortController
    modelContext?: ModelContext
    openPacketWebMcp?: { status: () => Diagnostics; refresh: () => Promise<void> }
  }
  owner[ACTIVE]?.abort()
  const controller = (owner[ACTIVE] = new AbortController())
  const signal = AbortSignal.any([lifetime, controller.signal])
  const context = owner.modelContext
  const status: Diagnostics = {
    mode: options?.mode ?? 'direct',
    session: options?.session ?? 'unpaired',
    state: 'unsupported',
    total: 0,
    registered: 0,
    failed: []
  }
  // Only expose a detached, bounded snapshot. Never retain arguments, responses or credentials.
  owner.openPacketWebMcp = {
    status: () => structuredClone(status),
    refresh: async () => {
      if (!signal.aborted) await options?.refresh()
    }
  }
  signal.addEventListener(
    'abort',
    () => {
      if (owner[ACTIVE] === controller) {
        delete owner.openPacketWebMcp
        delete owner[ACTIVE]
      }
    },
    { once: true }
  )
  if (typeof context?.registerTool !== 'function') return

  status.state = 'loading'
  const start = performance.now()
  const ready = load(signal)
    .then(async ({ tools }) => {
      if (signal.aborted) return
      status.catalogMs = elapsed(start)
      if (!Array.isArray(tools) || !tools.length) throw Error('Invalid WebMCP catalog')
      status.state = 'registering'
      status.total = tools.length
      await install(context, tools, signal, execute, status)
    })
    .catch((error) => {
      if (signal.aborted) return
      status.state = 'failed'
      status.catalogMs ??= elapsed(start)
      throw error
    })
  try {
    context.waitForToolsUntil?.(ready)
  } catch {
    console.warn('WebMCP readiness notification failed')
  }
  await ready
}
