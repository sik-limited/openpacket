import { operationSignal, progress } from '../../operation.ts'
import { m } from '#lib/paraglide/messages.js'
import { spawn } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { isAbsolute } from 'node:path'
import { workspaceFileAllowed } from '../../workspace.ts'
import { localModelProcess } from './local-model.ts'
import type { LocalEmbeddingProvider } from './semantic-index'

/** Opt-in local executable; input/output are JSON over stdio, without a shell or network dependency. */
export function localEmbeddingProvider(): LocalEmbeddingProvider | undefined {
  const binary = process.env.OPENPACKET_EMBED_BINARY,
    modelId = process.env.OPENPACKET_EMBED_MODEL
  if (!binary || !modelId || !isAbsolute(binary) || !workspaceFileAllowed(binary)) return undefined
  try {
    accessSync(binary, constants.X_OK)
  } catch {
    return undefined
  }
  return {
    modelId,
    embed: (texts) =>
      new Promise<number[][]>((resolve, reject) => {
        progress('embedding')
        const child = spawn(binary, [], {
          ...localModelProcess(),
          signal: operationSignal(),
          stdio: ['pipe', 'pipe', 'ignore'],
          shell: false
        })
        const chunks: Buffer[] = []
        let size = 0,
          settled = false
        const finish = (error?: Error, value?: number[][]) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          if (error) reject(error)
          else resolve(value!)
        }
        const timer = setTimeout(() => {
          child.kill('SIGKILL')
          finish(Error(m.app_embedding_timeout()))
        }, 30000)
        child.on('error', (error) => finish(error))
        child.stdout.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > 16_000_000) {
            child.kill('SIGKILL')
            finish(Error(m.app_embedding_response_size()))
          } else chunks.push(chunk)
        })
        child.on('close', (code) => {
          if (code !== 0) return finish(Error(m.app_embedding_unavailable()))
          try {
            const output = JSON.parse(Buffer.concat(chunks).toString('utf8'))
            if (!Array.isArray(output.vectors)) throw Error(m.app_embedding_response_invalid())
            finish(undefined, output.vectors)
          } catch (e) {
            finish(e instanceof Error ? e : Error(m.app_embedding_response_invalid()))
          }
        })
        child.stdin.on('error', () => {})
        child.stdin.end(JSON.stringify({ modelId, texts }))
      })
  }
}
