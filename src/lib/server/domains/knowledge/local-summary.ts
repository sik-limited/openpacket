import { operationSignal, progress } from '../../operation.ts'
import { m } from '#lib/paraglide/messages.js'
import { execFile } from 'node:child_process'
import { compiledLocalModel, localModelProcess } from './local-model.ts'
import type { Generator, SummarySentence } from './summaries'
export const localSummary: Generator = async (source) => {
  if (process.platform !== 'darwin' || process.env.OPENPACKET_LLM === 'off') return null
  try {
    const binary = await compiledLocalModel('summarize')
    progress('summarizing')
    const output = await new Promise<string>((ok, fail) => {
      const child = execFile(
        binary,
        { ...localModelProcess(), signal: operationSignal(), timeout: 45000, maxBuffer: 200000 },
        (error, stdout) => (error ? fail(error) : ok(stdout))
      )
      child.stdin?.on('error', fail)
      child.stdin?.end(JSON.stringify({ title: source.title, body: source.body, notes: source.notes }))
    })
    const result = JSON.parse(output) as { sentences: { text: string; field: string; quote: string }[] }
    if (!Array.isArray(result.sentences)) throw Error(m.app_summary_model_format())
    return result.sentences.map((sentence): SummarySentence => {
      if (
        (sentence.field !== 'body' && sentence.field !== 'notes') ||
        typeof sentence.quote !== 'string' ||
        !sentence.quote.trim()
      )
        throw Error(m.app_summary_source_format())
      const start = source[sentence.field].indexOf(sentence.quote)
      if (start < 0) throw Error(m.app_summary_quote_missing())
      return {
        text: sentence.text,
        sources: [
          {
            pageId: source.pageId,
            version: source.version,
            field: sentence.field,
            start,
            end: start + sentence.quote.length,
            quote: sentence.quote
          }
        ]
      }
    })
  } catch {
    operationSignal()?.throwIfAborted()
    return null
  }
}
