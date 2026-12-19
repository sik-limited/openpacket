export type WebMcpInput = Record<string, unknown>
export type WebMcpFailure = { ok: false; error: { code: string; message: string } & Record<string, unknown> }

export type WebMcpTool = {
  /** 1–128 characters of [A-Za-z0-9_.-]. */
  name: string
  title?: string
  description: string
  /** JSON Schema object describing the input. */
  inputSchema: Record<string, unknown>
  annotations?: { readOnlyHint?: boolean; consequentialHint?: boolean }
  /** Returns a JSON-serialisable result. Expected failures are returned as {@link WebMcpFailure}. */
  execute: (input: WebMcpInput, context: { signal?: AbortSignal }) => unknown | Promise<unknown>
}

/** Error for expected tool failures; `execute` wrappers turn it into `{ ok: false, error }`. */
export class WebMcpToolError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {}
  ) {
    super(message)
  }
}

const toolFailure = (
  code: string,
  message: string,
  details: Record<string, unknown> = {}
): WebMcpFailure => ({ ok: false, error: { code, message, ...details } })

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

type ExecuteCallback = (input: unknown, context?: unknown) => Promise<unknown>
type RegisteredDescriptor = Omit<WebMcpTool, 'execute'> & { execute: ExecuteCallback }
type ModelContext = {
  registerTool: (tool: RegisteredDescriptor, options?: { signal: AbortSignal }) => unknown
}

const TOOL_NAME = /^[A-Za-z0-9_.-]{1,128}$/
const ACTIVE_KEY = Symbol.for('karma.webmcp.active-tools')

function modelContextOf(owner: unknown): ModelContext | null {
  if (!owner || typeof owner !== 'object' || !('modelContext' in owner)) return null
  const context = owner.modelContext
  return context &&
    typeof context === 'object' &&
    'registerTool' in context &&
    typeof context.registerTool === 'function'
    ? (context as ModelContext)
    : null
}

/** Registrations made by this page, shared across HMR module instances so a remount replaces instead of duplicating. */
function activeTools(): Map<string, () => void> {
  const scope = globalThis as { [ACTIVE_KEY]?: Map<string, () => void> }
  return (scope[ACTIVE_KEY] ??= new Map())
}

async function run(tool: WebMcpTool, input: unknown, context: unknown): Promise<unknown> {
  try {
    const signal =
      isRecord(context) && typeof context.signal === 'object' && context.signal
        ? (context.signal as AbortSignal)
        : undefined
    return await tool.execute(isRecord(input) ? input : {}, { signal })
  } catch (error) {
    if (error instanceof WebMcpToolError) return toolFailure(error.code, error.message, error.details)
    return toolFailure(
      'internal_error',
      error instanceof Error ? error.message : 'The tool failed unexpectedly.'
    )
  }
}

/** Registers the tools and returns a disposer. Safe to call anywhere: without WebMCP it is a no-op. */
export function registerWebMcpTools(tools: WebMcpTool[]): () => void {
  if (typeof document === 'undefined') return () => {}
  const context = modelContextOf(document)
  if (!context) return () => {}
  const active = activeTools()
  const disposers: Array<() => void> = []
  for (const tool of tools) {
    if (!TOOL_NAME.test(tool.name)) continue
    // A previous mount that has not been torn down yet (HMR, `{#key}`) would make this a duplicate name.
    active.get(tool.name)?.()
    const { execute: _execute, ...descriptor } = tool
    const controller = new AbortController()
    try {
      const registration = context.registerTool(
        { ...descriptor, execute: (input, toolContext) => run(tool, input, toolContext) },
        { signal: controller.signal }
      )
      void Promise.resolve(registration).catch(() => controller.abort())
    } catch {
      controller.abort()
      continue
    }
    const entry = () => {
      if (active.get(tool.name) !== entry) return
      active.delete(tool.name)
      controller.abort()
    }
    active.set(tool.name, entry)
    disposers.push(entry)
  }
  return () => {
    for (const dispose of disposers.splice(0)) dispose()
  }
}
