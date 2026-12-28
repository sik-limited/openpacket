import { createHash } from 'node:crypto'
import { conversationMismatch } from '../src/lib/workspace-url.ts'
import { connect } from './local-client.mjs'

// Use only host metadata and process settings. Tool arguments are model-controlled.
// Do not use a user ID, request ID or progress token as a conversation identifier.
export function conversationKey(id = process.env.CODEX_THREAD_ID ?? process.env.OPENPACKET_CONVERSATION_ID) {
  if (id === undefined) return
  if (typeof id !== 'string' || !id.trim() || id.length > 1024) throw Error('Invalid host conversation ID')
  return createHash('sha256').update(id).digest('hex')
}

function reject(failure) {
  throw Object.assign(Error(failure.message), { failure })
}

export function conversationScope(initial) {
  const chats = new Map()
  let hostProvidesIds = false

  async function connection(meta, signal) {
    const supplied = meta?.threadId ?? meta?.['openai/session']
    if (supplied !== undefined) hostProvidesIds = true
    // Once the host supplies per-call IDs, never fall back to a process-wide ID.
    const key = supplied === undefined && hostProvidesIds ? undefined : conversationKey(supplied)
    const client = await connect(undefined, signal, key)
    // A host can multiplex several chats over one transport. Metadata-free requests
    // must never inherit whichever chat happened to call a tool most recently.
    if (!key && (hostProvidesIds || client.id !== initial.id)) {
      reject({
        code: conversationMismatch.code,
        message:
          'No chat ID was supplied. Use a separate chat and an independent MCP session for this workspace, or return to the original workspace.'
      })
    }
    const chat = chats.get(key)
    if (chat && chat.workspace !== client.id) reject(conversationMismatch)
    return client
  }

  function beforeWrite(client) {
    const chat = chats.get(client.conversation)
    if ((chat ? chat.acknowledged : initial.selection) !== client.selection) {
      reject({
        code: 'workspace_changed',
        message: 'The gallery selection changed. Read get_workspace or get_editor_context in the correct chat before writing. Never replay a previous chat’s edits.'
      })
    }
  }

  function acknowledge(client) {
    // Commit local state only after the server has accepted this binding. A resumed
    // chat may first encounter the wrong gallery selection and later switch back.
    chats.set(client.conversation, { workspace: client.id, acknowledged: client.selection })
  }

  return { connection, beforeWrite, acknowledge }
}
