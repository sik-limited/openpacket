import { workspaceFileAllowed } from '../../workspace.ts'
import { m } from '#lib/paraglide/messages.js'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { DomUtils, parseDocument } from 'htmlparser2'
import postcss from 'postcss'
import { MAX_ASSET_BYTES, ORDINARY_ASSET_BYTES } from '../../../domains/library/asset-formats.ts'
import { referencedAssetHashes } from '../../../domains/library/asset-references.ts'
import { inspectAssetBytes } from './assets.ts'

export type ImportFile = { path: string; selector?: string }
export type ImportAsset = { hash: string; path: string; bytes: Uint8Array }
export type ImportPage = {
  path: string
  title: string
  html: string
  css: string
  js: string
  assetHashes: string[]
  duplicateOf?: string
}
export type ImportResult = {
  valid: boolean
  expectedCount: number
  pages: ImportPage[]
  assets: ImportAsset[]
  failures: { path: string; message: string }[]
}
const hash = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')
function within(root: string, candidate: string) {
  const rel = relative(root, candidate)
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}
function safeFile(root: string, base: string, path: string) {
  if (!path || isAbsolute(path) || path.includes('\\') || path.includes('\0'))
    throw Error(m.app_import_disallowed_path({ path }))
  let decoded: string
  try {
    decoded = decodeURIComponent(path.split(/[?#]/)[0])
  } catch {
    throw Error(m.app_import_invalid_path({ path }))
  }
  if (isAbsolute(decoded) || decoded.includes('\\') || decoded.includes('\0'))
    throw Error(m.app_import_disallowed_path({ path }))
  const resolved = resolve(base, decoded)
  if (!within(root, resolved) || !workspaceFileAllowed(resolved))
    throw Error(m.app_import_path_outside_folder({ path }))
  let component = root
  for (const part of relative(root, resolved).split(sep)) {
    component = resolve(component, part)
    try {
      if (lstatSync(component).isSymbolicLink()) throw Error(m.app_import_symlink_unsupported({ path }))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw Error(m.app_import_file_missing({ path }))
      throw e
    }
  }
  let real: string
  try {
    real = realpathSync.native(resolved)
  } catch {
    throw Error(m.app_import_file_missing({ path }))
  }
  if (!within(root, real) || !workspaceFileAllowed(real))
    throw Error(m.app_import_file_outside_folder({ path }))
  const file = statSync(real)
  if (!file.isFile() || file.nlink !== 1)
    throw Error(m.app_import_file_outside_folder({ path }))
  return real
}
function inlineAsset(url: string) {
  const data =
    url.length <= Math.ceil(ORDINARY_ASSET_BYTES / 3) * 4 + 128
      ? /^data:(image\/(?:png|jpeg|gif|webp|avif|svg\+xml)|font\/(?:woff2?|otf|ttf)|application\/(?:font-woff|octet-stream));base64,([a-z0-9+/]+={0,2})$/i.exec(
          url
        )
      : null
  if (data && data[2].length % 4 === 0) {
    const bytes = Buffer.from(data[2], 'base64')
    try {
      const mime = inspectAssetBytes(bytes)
      const declared = data[1].toLowerCase()
      if (
        bytes.length <= ORDINARY_ASSET_BYTES &&
        (declared === mime ||
          (declared === 'application/font-woff' && mime === 'font/woff') ||
          (declared === 'application/octet-stream' && mime.startsWith('font/')))
      ) {
        const digest = hash(bytes)
        const ext = mime === 'image/svg+xml' ? 'svg' : mime.split('/')[1]
        return { hash: digest, path: `inline-${digest.slice(0, 12)}.${ext}`, bytes }
      }
    } catch {
      // Invalid data URLs use the same message as unsupported declarations.
    }
  }
  throw Error(m.app_import_data_unsupported())
}
function cssRefs(css: string, add: (url: string) => string) {
  const root = postcss.parse(css)
  root.walkAtRules((rule) => {
    if (rule.name.toLowerCase() === 'import') throw Error(m.app_import_css_import_unsupported())
  })
  root.walkDecls((decl) => {
    if (/\\|expression\s*\(/i.test(decl.value)) throw Error(m.app_import_css_reference_unresolved())
    const expression = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s)]+))\s*\)/gi
    const remaining = decl.value.replace(expression, '')
    if (/url\s*\(/i.test(remaining)) throw Error(m.app_import_css_url_unresolved())
    decl.value = decl.value.replace(expression, (_whole, a, b, c) => `url("${add(a ?? b ?? c)}")`)
  })
  return root.toString()
}
export function prepareImport(input: { root: string; files: ImportFile[] }): ImportResult {
  if (!Array.isArray(input.files) || input.files.length === 0 || input.files.length > 500)
    throw Error(m.app_import_file_range())
  if (!workspaceFileAllowed(input.root)) throw Error(m.app_import_root_not_directory())
  const root = realpathSync.native(input.root)
  if (!statSync(root).isDirectory()) throw Error(m.app_import_root_not_directory())
  const pages: ImportPage[] = [],
    failures: ImportResult['failures'] = [],
    allAssets = new Map<string, ImportAsset>(),
    seen = new Map<string, string>()
  for (const item of input.files) {
    try {
      if (typeof item.path !== 'string' || (item.selector !== undefined && typeof item.selector !== 'string'))
        throw Error(m.app_import_invalid_file_selection())
      if (!/\.html?$/i.test(item.path)) throw Error(m.app_import_html_only())
      const path = safeFile(root, root, item.path),
        html = readFileSync(path, 'utf8')
      if (Buffer.byteLength(html) > 12_000_000) throw Error(m.app_import_html_too_large())
      const doc = parseDocument(html),
        elements = DomUtils.findAll((node) => 'attribs' in node, doc.children)
      const styles: string[] = [],
        localAssets = new Map<string, ImportAsset>()
      const asset = (url: string, base: string): string => {
        if (!url || url.startsWith('#')) return url
        if (/^data:/i.test(url)) {
          const item = inlineAsset(url)
          if (!localAssets.has(item.hash)) localAssets.set(item.hash, item)
          return 'asset://' + item.hash
        }
        if (/^(?:[a-z][a-z\d+.-]*:|\/\/|\/)/i.test(url)) throw Error(m.app_import_external_resource({ url }))
        const file = safeFile(root, base, url)
        if (statSync(file).size > MAX_ASSET_BYTES) throw Error(m.app_import_asset_too_large({ url }))
        const bytes = readFileSync(file)
        inspectAssetBytes(bytes)
        const digest = hash(bytes)
        localAssets.set(digest, { hash: digest, path: relative(root, file), bytes })
        return `asset://${digest}`
      }
      const base = resolve(path, '..')
      const readText = (url: string, from: string, extension: RegExp) => {
        if (/^(?:[a-z][a-z\d+.-]*:|\/\/|\/)/i.test(url)) throw Error(m.app_import_external_resource({ url }))
        if (!extension.test(url.split(/[?#]/)[0])) throw Error(m.app_import_unsupported_file({ url }))
        const file = safeFile(root, from, url),
          data = readFileSync(file, 'utf8')
        if (Buffer.byteLength(data) > 1_000_000) throw Error(m.app_import_file_too_large({ url }))
        return { file, data }
      }
      const mediaWrap = (css: string, media: string | undefined) => {
        if (!media || media === 'all') return css
        if (!/^[a-zA-Z0-9\s:(),.\-/%]+$/.test(media)) throw Error(m.app_import_unsupported_media_query())
        return `@media ${media} {\n${css}\n}`
      }
      for (const node of elements) {
        const tag = node.name.toLowerCase(),
          attrs = node.attribs
        if (['iframe', 'object', 'embed', 'base', 'form', 'meta'].includes(tag))
          throw Error(m.app_import_unsupported_element({ tag }))
        if (tag === 'script') {
          // GLSL data blocks are part of the page, never a file or executable import.
          if (
            !/^x-shader\/x-(?:vertex|fragment)$/i.test(attrs.type ?? '') ||
            Object.keys(attrs).some((key) => !['type', 'id'].includes(key))
          )
            throw Error(m.app_import_unsupported_element({ tag }))
          for (let parent = node.parent; parent; parent = parent.parent) {
            if ('name' in parent && ['svg', 'math'].includes(parent.name.toLowerCase()))
              throw Error(m.app_import_unsupported_element({ tag }))
          }
          continue
        }
        if (tag === 'link') {
          if ((attrs.rel ?? '').toLowerCase() !== 'stylesheet' || !attrs.href || attrs.integrity)
            throw Error(m.app_import_unsupported_link_element())
          const sheet = readText(attrs.href, base, /\.css$/i),
            css = cssRefs(sheet.data, (url) => asset(url, resolve(sheet.file, '..')))
          styles.push(mediaWrap(css, attrs.media))
          DomUtils.removeElement(node)
          continue
        }
        for (const [key, value] of Object.entries(attrs)) {
          const attr = key.toLowerCase()
          if (attr.startsWith('on') || attr === 'srcdoc' || attr === 'srcset')
            throw Error(m.app_import_unsupported_attribute({ attribute: attr }))
          if ((attr === 'href' || attr === 'xlink:href') && value && !value.startsWith('#'))
            throw Error(m.app_import_unsupported_linked_resource())
          if (attr === 'src' && !['img', 'video', 'audio', 'source'].includes(tag))
            throw Error(m.app_import_unsupported_src({ tag }))
          if (attr === 'poster' && tag !== 'video') throw Error(m.app_import_unsupported_poster())
          if (['src', 'poster'].includes(attr)) node.attribs[key] = asset(value, base)
          if (attr === 'style') {
            const rule = postcss.parse(cssRefs(`x{${value}}`, (url) => asset(url, base))).first
            if (!rule || rule.type !== 'rule') throw Error(m.app_import_inline_style_error())
            node.attribs[key] = rule.nodes.map((n) => n.toString()).join(';')
          }
        }
        if (tag === 'style') {
          styles.push(
            mediaWrap(
              cssRefs(DomUtils.textContent(node), (url) => asset(url, base)),
              attrs.media
            )
          )
          DomUtils.removeElement(node)
        }
      }
      const body = elements.find((node) => node.name.toLowerCase() === 'body')
      const headShaders = elements
        .filter(
          (node) =>
            node.name === 'script' && node.parent && 'name' in node.parent && node.parent.name === 'head'
        )
        .map((node) => DomUtils.getOuterHTML(node))
        .join('')
      let parts = [body ? headShaders + DomUtils.getInnerHTML(body) : DomUtils.getOuterHTML(doc)]
      if (item.selector) {
        const selector = item.selector
        if (!/^(?:#[\w-]+|\.[\w-]+|[a-zA-Z][\w-]*)$/.test(selector))
          throw Error(m.app_import_selector_format())
        const matches = elements.filter((node) =>
          selector[0] === '#'
            ? node.attribs.id === selector.slice(1)
            : selector[0] === '.'
              ? (node.attribs.class ?? '').split(/\s+/).includes(selector.slice(1))
              : node.name.toLowerCase() === selector.toLowerCase()
        )
        if (!matches.length) throw Error(m.app_import_selector_missing())
        parts = matches.map((node) => DomUtils.getOuterHTML(node))
      }
      const css = styles.join('\n')
      for (const [index, part] of parts.entries()) {
        const digest = hash(part),
          duplicateOf = seen.get(digest)
        if (!duplicateOf) seen.set(digest, item.path)
        pages.push({
          path: item.path,
          title: parts.length > 1 ? `${item.path} ${index + 1}` : item.path,
          html: part,
          css,
          js: '',
          assetHashes: referencedAssetHashes({ html: part, css, js: '' }),
          ...(duplicateOf ? { duplicateOf } : {})
        })
      }
      for (const [key, value] of localAssets) allAssets.set(key, value)
    } catch (error) {
      failures.push({
        path: item?.path ?? '',
        message: error instanceof Error ? error.message : String(error)
      })
    }
  }
  const used = new Set(pages.flatMap((page) => page.assetHashes))
  return {
    valid: failures.length === 0,
    expectedCount: pages.length,
    pages,
    assets: [...allAssets.values()].filter((asset) => used.has(asset.hash)),
    failures
  }
}
