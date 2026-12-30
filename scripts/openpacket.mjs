#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { text } from 'node:stream/consumers'
import { conversationKey } from './conversation.mjs'
import { connect, origin } from './local-client.mjs'

const help = `openpacket list [query] [--offset N] [--limit N]
openpacket describe NAME
openpacket call NAME [--json '{...}' | --json -] [--request-id ID] [--dry-run] [--fields id,revision] [--in FILE] [--out FILE]
openpacket download FILE_ID --out FILE
openpacket watch [PROJECT_ID | skills]
openpacket pair
All commands: --workspace ID overrides OPENPACKET_WORKSPACE. If OPENPACKET_URL includes ?workspace=ID, IDs must match.
Without an explicit workspace, commands follow the gallery selection.
For agent calls, OPENPACKET_CONVERSATION_ID or CODEX_THREAD_ID binds a chat to one workspace.`
async function download(request, fileId, path) {
  if (!path || !/^[a-f0-9-]{36}$/.test(fileId)) throw Error('Expected file ID and --out path')
  const response = await request('files/' + fileId)
  await writeFile(path, new Uint8Array(await response.arrayBuffer()), { flag: 'wx', mode: 0o600 })
}
async function main() {
  const {
    positionals: [action, name, ...rest],
    values,
    tokens
  } = parseArgs({
    tokens: true,
    allowPositionals: true,
    options: {
      workspace: { type: 'string' },
      json: { type: 'string' },
      in: { type: 'string' },
      out: { type: 'string' },
      'request-id': { type: 'string' },
      'dry-run': { type: 'boolean' },
      fields: { type: 'string' },
      offset: { type: 'string' },
      limit: { type: 'string' },
      help: { type: 'boolean', short: 'h' }
    }
  })
  if (tokens.filter((token) => token.kind === 'option' && token.name === 'workspace').length > 1)
    throw Error('Duplicate --workspace option')
  if (values.help || !action) {
    console.log(help)
    return
  }
  if (rest.length) throw Error(help)
  const client = await connect(values.workspace, undefined, conversationKey())
  const { id, request, execute } = client
  if (action === 'watch') {
    const { watchSelected } = await import('./workspace-events.mjs')
    const controller = new AbortController()
    process.once('SIGINT', () => controller.abort())
    return watchSelected(client, name, controller.signal, (event) => console.log(JSON.stringify(event)))
  }
  if (action === 'pair') {
    const response = await request('pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    })
    const url = new URL('/', origin)
    if (id !== 'default') url.searchParams.set('workspace', id)
    url.hash = 'openpacket-pair=' + (await response.json()).ticket
    return { url: url.href, expiresInSeconds: 60 }
  }
  if (action === 'list') {
    const offset = Number(values.offset ?? 0)
    const result = await execute('find_commands', { query: name, offset, limit: Number(values.limit ?? 100) })
    while (values.limit === undefined && result.next !== undefined) {
      const page = await execute('find_commands', { query: name, offset: result.next, limit: 100 })
      result.commands.push(...page.commands)
      result.next = page.next
    }
    return result
  }
  if (!name) throw Error(help)
  if (action === 'describe') return execute('describe_command', { name })
  if (action === 'download') {
    await download(request, name, values.out)
    return { saved: values.out }
  }
  if (action !== 'call') throw Error(help)
  const args = JSON.parse(values.json === '-' ? await text(process.stdin) : (values.json ?? '{}'))
  if (values['dry-run'] && (values.in || values.out)) throw Error('Dry runs do not transfer files')
  if (values.in) {
    if (!['upload_asset', 'restore_backup'].includes(name) || args.fileId)
      throw Error('Use --in for upload_asset or restore_backup')
    const upload = await request('files', {
      method: 'POST',
      body: await readFile(values.in),
      headers: { 'Content-Type': 'application/octet-stream' }
    })
    args.fileId = (await upload.json()).fileId
  }
  const fields = values.fields?.split(',').map((field) => field.trim())
  if (values.out && fields && !fields.includes('fileId')) throw Error('--out requires the fileId field')
  const result = await execute(name, args, {
    requestId: values['request-id'],
    dryRun: values['dry-run'],
    fields
  })
  if (values.out) await download(request, result.fileId, values.out)
  return result
}
try {
  const result = await main()
  if (result !== undefined) console.log(JSON.stringify(result))
} catch (error) {
  console.error(JSON.stringify(error.failure ?? { message: error.message }))
  process.exitCode = { 400: 2, 403: 3, 409: 4 }[error.status] ?? (error instanceof SyntaxError ? 2 : 1)
}
