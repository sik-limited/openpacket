import { m } from '#lib/paraglide/messages.js'
import { Parser } from 'htmlparser2'
import type { Source } from '../../types.ts'

const assetPrefix = 'asset://'
const hashPattern = /^[a-f0-9]{64}$/

/** Replace only resource-bearing HTML attributes and CSS url() values. */
export function resolveAssetUrls<T extends Source>(source: T, resolve: (hash: string) => string): T {
  const url = (value: string) => {
    if (!value.startsWith(assetPrefix)) return value
    const hash = value.slice(assetPrefix.length)
    if (!hashPattern.test(hash)) throw Error(m.app_library_invalid_reference())
    return resolve(hash)
  }
  const css = (value: string) =>
    value.replace(
      /url\(\s*(["']?)(asset:\/\/[^\s"')]*)(?:\1)\s*\)/gi,
      (_match, quote: string, ref: string) => `url(${quote}${url(ref)}${quote})`
    )
  if (!source.html.includes(assetPrefix)) return { ...source, css: css(source.css) }
  const changes: { start: number; end: number; value: string }[] = []
  const elements: string[] = []
  const parser = new Parser(
    {
      onopentagname(name) {
        elements.push(name.toLowerCase())
      },
      onattribute(name, value) {
        const tag = elements.at(-1),
          attr = name.toLowerCase()
        let next = value
        if (attr === 'style') next = css(value)
        else if (attr === 'srcset' && (tag === 'source' || tag === 'img'))
          next = value.replace(
            /(^|[\s,])(asset:\/\/[^,\s]+)/g,
            (_, prefix: string, ref: string) => prefix + url(ref)
          )
        else if (
          (attr === 'src' && ['img', 'video', 'audio', 'source'].includes(tag ?? '')) ||
          (attr === 'poster' && tag === 'video')
        )
          next = url(value)
        if (next !== value) {
          const raw = source.html.slice(parser.startIndex, parser.endIndex + 1)
          const offset = raw.indexOf(value)
          if (offset < 0) throw Error(m.app_library_unresolved_reference())
          changes.push({
            start: parser.startIndex + offset,
            end: parser.startIndex + offset + value.length,
            value: next
          })
        }
      },
      ontext(value) {
        if (elements.at(-1) !== 'style') return
        const next = css(value)
        if (next !== value) changes.push({ start: parser.startIndex, end: parser.endIndex + 1, value: next })
      },
      onclosetag() {
        elements.pop()
      }
    },
    { decodeEntities: false }
  )
  parser.end(source.html)
  const parts: string[] = []
  let cursor = 0
  for (const change of changes) {
    parts.push(source.html.slice(cursor, change.start), change.value)
    cursor = change.end
  }
  parts.push(source.html.slice(cursor))
  return { ...source, html: parts.join(''), css: css(source.css) }
}
/** Extract the exact references to validate when saving a new page version. */
export function referencedAssetHashes(source: Source): string[] {
  const found = new Set<string>()
  resolveAssetUrls(source, (hash) => {
    found.add(hash)
    return assetPrefix + hash
  })
  return [...found]
}
