/** Karma page source contract shared by the editor, MCP and the collaboration Worker.
 * A page is plain source: `{ html, css, js }`. Edits splice the original text by parser source
 * ranges, so untouched markup is never re-serialised and no regular expression balances tags.
 */
import { parseDocument, DomUtils } from 'htmlparser2'
import postcss from 'postcss'
import { PAGE_SELECTOR_GUIDANCE } from './page-selector-contract.ts'

type Node = ReturnType<typeof parseDocument>['children'][number]
type Element = Extract<Node, { attribs: unknown }>
type RecordValue = Record<string, any>

export type PagePart = 'html' | 'css' | 'js'
export type PageSource = {
  type: 'html'
  html: string
  css: string
  js: string
  [key: string]: unknown
}
export type PageOperationResult = { i: number; op: string; changed: boolean }
export type PageIssue = { code: string; severity: 'error' | 'warning'; message: string; selector?: string }
export type PageOutlineNode = { s: string; t: string; d: number; n: number; x: string; c: number; h?: string }

export class PagePatchError extends Error {
  readonly code: string
  readonly operationIndex?: number
  constructor(code: string, message: string, operationIndex?: number) {
    super(message)
    this.code = code
    this.operationIndex = operationIndex
    this.name = 'PagePatchError'
  }
}

export const PAGE_OPERATIONS = [
  'replace',
  'remove',
  'insert',
  'move',
  'set_text',
  'set_html',
  'set_attrs',
  'edit',
  'append',
  'set',
  'import',
  'set_style',
  'set_class',
  'duplicate',
  'wrap',
  'unwrap'
] as const
export type PageOperationName = (typeof PAGE_OPERATIONS)[number]
const PARTS: readonly PagePart[] = ['html', 'css', 'js']
const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr'
])
const OUTLINE_SKIP = new Set([
  'script',
  'style',
  'meta',
  'link',
  'br',
  'wbr',
  'source',
  'track',
  'title',
  'base'
])

const isRecord = (value: unknown): value is RecordValue =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const isElement = (node: unknown): node is Element =>
  !!node && typeof node === 'object' && 'attribs' in (node as object)
const text = (value: unknown) => (typeof value === 'string' ? value : '')

export function createPageSource(input: { html?: unknown; css?: unknown; js?: unknown } = {}): PageSource {
  return {
    type: 'html',
    html: text(input.html),
    css: text(input.css),
    js: text(input.js)
  }
}

/** Parses the persisted `rawContent` JSON. Anything that is not a page source is rejected. */
export function parsePageSource(raw: string | null | undefined): PageSource | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw)
    return isRecord(value) && value.type === 'html' ? { ...value, ...createPageSource(value) } : null
  } catch {
    return null
  }
}

const closeTagSafe = (value: string, tag: string) => value.replace(new RegExp(`</(${tag})`, 'gi'), '<\\/$1')

/** Unsanitised single-string form of a page, used as the uncompiled fallback body. */
export function buildPageContent(html: string, css = '', js = ''): string {
  return `${css ? `<style>${closeTagSafe(css, 'style')}</style>` : ''}${html}${js ? `<script type="module">${closeTagSafe(js, 'script')}</script>` : ''}`
}

/** FNV-1a, stable across Worker, Node and browser without crypto. */
export function pageHash(value: string): string {
  let hash = 2166136261
  for (let index = 0; index < value.length; index++)
    hash = Math.imul(hash ^ value.charCodeAt(index), 16777619)
  return (hash >>> 0).toString(36)
}

const parse = (html: string) =>
  parseDocument(html, { withStartIndices: true, withEndIndices: true, decodeEntities: true })
function elements(html: string): Element[] {
  return DomUtils.findAll((node) => isElement(node), parse(html).children) as Element[]
}
const elementChildren = (node: { children?: Node[] } | null | undefined) =>
  (node?.children ?? []).filter(isElement) as Element[]
const parentElement = (node: Element) => (isElement(node.parent) ? (node.parent as Element) : null)

// --- Selectors -------------------------------------------------------------------------------

type Positions = WeakMap<Element, { child: number; type: number }>

// A parsed tree has fixed sibling order. Index each sibling list at most once per tree.
function positionOf(node: Element, positions: Positions) {
  if (!positions.has(node)) {
    const types = new Map<string, number>()
    let child = 0
    for (const sibling of elementChildren(node.parent as { children?: Node[] })) {
      const type = (types.get(sibling.name) ?? 0) + 1
      types.set(sibling.name, type)
      positions.set(sibling, { child: ++child, type })
    }
  }
  return positions.get(node)
}

function compoundPredicate(source: string, positions: Positions): ((node: Element) => boolean) | null {
  const tests: Array<(node: Element) => boolean> = []
  let rest = source
  const tag = rest.match(/^(?:\*|[a-zA-Z][\w-]*)/)
  if (tag) {
    rest = rest.slice(tag[0].length)
    if (tag[0] !== '*') tests.push((node) => node.name.toLowerCase() === tag[0].toLowerCase())
  }
  while (rest) {
    let match: RegExpMatchArray | null
    if ((match = rest.match(/^#([^\s#.[\]>+~,():]+)/))) {
      const id = match[1]
      tests.push((node) => node.attribs.id === id)
    } else if ((match = rest.match(/^\.([^\s#.[\]>+~,():]+)/))) {
      const name = match[1]
      tests.push((node) => (node.attribs.class ?? '').split(/\s+/).includes(name))
    } else if ((match = rest.match(/^\[([\w:-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\s\]]+)))?\]/))) {
      const [, name, a, b, c] = match
      const expected = a ?? b ?? c
      tests.push(
        (node) =>
          Object.hasOwn(node.attribs, name) && (expected === undefined || node.attribs[name] === expected)
      )
    } else if ((match = rest.match(/^:nth-(of-type|child)\((\d+)\)/))) {
      const ofType = match[1] === 'of-type'
      const position = Number(match[2])
      tests.push((node) => positionOf(node, positions)?.[ofType ? 'type' : 'child'] === position)
    } else return null
    rest = rest.slice(match[0].length)
  }
  return tests.length || tag ? (node) => tests.every((test) => test(node)) : null
}

/** Supported: compound simple selectors (`tag#id.class[attr="v"]:nth-of-type(n)`) joined by descendant or `>` combinators. */
export function selectorPredicate(
  selector: string,
  positions: Positions = new WeakMap()
): ((element: Element) => boolean) | null {
  const steps: Array<{ test: (node: Element) => boolean; child: boolean }> = []
  let part = '',
    quote = '',
    brackets = 0,
    parens = 0,
    child = false,
    pendingChild = false
  const flush = () => {
    if (!part) return true
    const test = compoundPredicate(part, positions)
    if (!test) return false
    steps.push({ test, child })
    part = ''
    child = false
    return true
  }
  for (const character of selector.trim()) {
    if (quote) {
      part += character
      if (character === quote) quote = ''
      continue
    }
    if (character === '"' || character === "'") {
      quote = character
      part += character
      continue
    }
    if (character === '[') brackets++
    if (character === ']') brackets--
    if (character === '(') parens++
    if (character === ')') parens--
    if (brackets < 0 || brackets > 1 || parens < 0 || parens > 1) return null
    if (!brackets && !parens && (/\s/.test(character) || character === '>')) {
      if (!flush()) return null
      if (character === '>') {
        if (pendingChild || !steps.length) return null
        pendingChild = true
      }
      continue
    }
    if (!part && pendingChild) {
      child = true
      pendingChild = false
    }
    part += character
  }
  if (quote || brackets || parens || pendingChild || !flush() || !steps.length) return null
  // Karma's canvas uses body > ... to anchor anonymous nodes in an HTML fragment.
  const fromBody = /^body\s*>/i.test(selector.trim())
  const matches = (node: Element, index: number): boolean => {
    if (!steps[index].test(node)) return false
    if (index === 0) return true
    let ancestor = parentElement(node)
    if (!ancestor && index === 1 && fromBody) return true
    if (steps[index].child) return !!ancestor && matches(ancestor, index - 1)
    for (; ancestor; ancestor = parentElement(ancestor)) if (matches(ancestor, index - 1)) return true
    return false
  }
  return (node) => matches(node, steps.length - 1)
}

function selectedIn(nodes: Element[], selector: string, positions?: Positions): Element[] {
  const predicate = selectorPredicate(selector, positions)
  if (!predicate) throw new PagePatchError('unsupported_selector', PAGE_SELECTOR_GUIDANCE)
  return nodes.filter(predicate)
}
type StyleBatch = {
  nodes: Element[]
  positions: Positions
  edits: Map<Element, { start: number; end: number; text: string }>
}
function single(html: string, selector: string, batch?: StyleBatch): Element {
  const matches = selectedIn(batch?.nodes ?? elements(html), selector, batch?.positions)
  if (matches.length !== 1)
    throw new PagePatchError(
      matches.length ? 'ambiguous_selector' : 'selector_not_found',
      `Selector ${selector} matched ${matches.length} elements; exactly one is required.`
    )
  return matches[0]
}
function range(node: Element): [number, number] {
  if (node.startIndex == null || node.endIndex == null)
    throw new PagePatchError('invalid_html', 'Element has no source range.')
  return [node.startIndex, node.endIndex + 1]
}
function openingTagEnd(html: string, start: number): number {
  let quote = ''
  for (let index = start; index < html.length; index++) {
    const char = html[index]
    if (quote) {
      if (char === quote) quote = ''
    } else if (char === '"' || char === "'") quote = char
    else if (char === '>') return index + 1
  }
  throw new PagePatchError('invalid_html', 'Unterminated opening tag.')
}
/** Source offsets of an element's inner content, or null for void / unclosed elements. */
function innerRange(html: string, node: Element): [number, number] | null {
  const [start, end] = range(node)
  const closing = html.slice(start, end).match(new RegExp(`</${node.name}\\s*>$`, 'i'))
  if (!closing || VOID_TAGS.has(node.name.toLowerCase())) return null
  return [openingTagEnd(html, start), end - closing[0].length]
}

/** Shortest stable selector that matches exactly this element. */
function uniqueSelector(node: Element, idCounts: Map<string, number>): string {
  const segments: string[] = []
  for (let current: Element | null = node; current; current = parentElement(current)) {
    const id = current.attribs.id
    if (id && /^[A-Za-z_][\w-]*$/.test(id) && idCounts.get(id) === 1) {
      segments.unshift(`#${id}`)
      break
    }
    const sameTag = elementChildren(current.parent as { children?: Node[] }).filter(
      (sibling) => sibling.name === current!.name
    )
    segments.unshift(
      sameTag.length > 1 ? `${current.name}:nth-of-type(${sameTag.indexOf(current) + 1})` : current.name
    )
  }
  return segments.join(' > ')
}
function countIds(nodes: Element[]) {
  const counts = new Map<string, number>()
  for (const node of nodes)
    if (node.attribs.id) counts.set(node.attribs.id, (counts.get(node.attribs.id) ?? 0) + 1)
  return counts
}

/** outerHTML source of the single element a selector matches, or null when nothing matches. */
export function elementSource(html: string, selector: string): string | null {
  const matches = selectedIn(elements(html), selector)
  if (!matches.length) return null
  if (matches.length > 1)
    throw new PagePatchError(
      'ambiguous_selector',
      `Selector ${selector} matched ${matches.length} elements; exactly one is required.`
    )
  const [start, end] = range(matches[0])
  return html.slice(start, end)
}

// --- Operations ------------------------------------------------------------------------------

const escapedText = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escapedAttr = (value: string) => escapedText(value).replace(/"/g, '&quot;')

function insertAt(html: string, selector: string, insertion: string, position: unknown): string {
  const node = single(html, selector)
  const [start, end] = range(node)
  if (position === 'before') return html.slice(0, start) + insertion + html.slice(start)
  if (position === 'after') return html.slice(0, end) + insertion + html.slice(end)
  if (position !== 'prepend' && position !== 'append')
    throw new PagePatchError('invalid_position', 'position must be before, after, prepend or append.')
  const inner = innerRange(html, node)
  if (!inner)
    throw new PagePatchError(
      'invalid_child_target',
      `${position} requires an element with an explicit closing tag.`
    )
  const offset = position === 'prepend' ? inner[0] : inner[1]
  return html.slice(0, offset) + insertion + html.slice(offset)
}

/** Rewrites one element's opening tag with the given attributes; everything else stays as written. */
function openingEdit(html: string, node: Element, attrs: Record<string, string>) {
  const [start] = range(node)
  const openingEnd = openingTagEnd(html, start)
  const selfClosing = html.slice(start, openingEnd).endsWith('/>')
  const rendered = Object.entries(attrs)
    .map(([key, value]) => (value === '' ? ` ${key}` : ` ${key}="${escapedAttr(value)}"`))
    .join('')
  return { start, end: openingEnd, text: `<${node.name}${rendered}${selfClosing ? ' />' : '>'}` }
}
function withAttributes(html: string, node: Element, attrs: Record<string, string>) {
  const edit = openingEdit(html, node, attrs)
  return html.slice(0, edit.start) + edit.text + html.slice(edit.end)
}
function applyStyleBatch(html: string, batch: StyleBatch) {
  const parts: string[] = []
  let offset = 0
  for (const edit of [...batch.edits.values()].sort((a, b) => a.start - b.start)) {
    parts.push(html.slice(offset, edit.start), edit.text)
    offset = edit.end
  }
  parts.push(html.slice(offset))
  return parts.join('')
}
/** `attrs` with `name` set, or removed when the value is empty. Attribute order is preserved. */
function withOptional(attrs: Record<string, string>, name: string, value: string): Record<string, string> {
  const next = { ...attrs }
  if (value) next[name] = value
  else delete next[name]
  return next
}
/** Inline style declarations in source order. Splits on `;` outside quotes and parentheses. */
function styleDeclarations(style: string): Map<string, string> {
  const declarations = new Map<string, string>()
  let part = '',
    quote = '',
    depth = 0
  const flush = () => {
    const colon = part.indexOf(':')
    const name = colon > 0 ? part.slice(0, colon).trim() : ''
    const value = colon > 0 ? part.slice(colon + 1).trim() : ''
    if (name && value) declarations.set(name.startsWith('--') ? name : name.toLowerCase(), value)
    part = ''
  }
  for (const character of style) {
    if (quote) {
      if (character === quote) quote = ''
    } else if (character === '"' || character === "'") quote = character
    else if (character === '(') depth++
    else if (character === ')') depth = Math.max(0, depth - 1)
    else if (character === ';' && !depth) {
      flush()
      continue
    }
    part += character
  }
  flush()
  return declarations
}

function replaceLiteral(
  source: string,
  find: string,
  replacement: string,
  all: boolean,
  label: string
): string {
  if (!find) throw new PagePatchError('missing_field', 'edit: find must be a non-empty string.')
  const count = source.split(find).length - 1
  if (!count) throw new PagePatchError('find_not_found', `edit: find matched nothing in ${label}.`)
  if (count > 1 && !all)
    throw new PagePatchError(
      'find_ambiguous',
      `edit: find matched ${count} times in ${label}; add context, scope with selector, or pass all:true.`
    )
  return source.split(find).join(replacement)
}

/** Applies 1–100 operations atomically: any failure throws and leaves the input untouched. */
export function applyPageDocumentOperations(document: PageSource, operations: Record<string, unknown>[]) {
  if (!Array.isArray(operations) || !operations.length || operations.length > 100)
    throw new PagePatchError('invalid_operations', 'Provide 1–100 operations.')
  const next = { html: document.html, css: document.css, js: document.js }
  const results: PageOperationResult[] = []
  let batch: StyleBatch | undefined
  for (let index = 0; index < operations.length; index++) {
    const before = { ...next }
    try {
      const op = operations[index] as RecordValue
      if (!isRecord(op)) throw new PagePatchError('invalid_operation', 'Operation must be an object.')
      const requireString = (name: string) => {
        if (typeof op[name] !== 'string')
          throw new PagePatchError('missing_field', `${op.op}: ${name} must be a string.`)
        return op[name] as string
      }
      const part = (): PagePart => {
        const value = op.part ?? 'html'
        if (!PARTS.includes(value)) throw new PagePatchError('invalid_part', 'part must be html, css or js.')
        return value
      }
      switch (op.op as PageOperationName) {
        case 'replace':
        case 'remove': {
          const [start, end] = range(single(next.html, requireString('selector')))
          next.html =
            next.html.slice(0, start) +
            (op.op === 'replace' ? requireString('html') : '') +
            next.html.slice(end)
          break
        }
        case 'insert':
          next.html = insertAt(
            next.html,
            requireString('selector'),
            requireString('html'),
            op.position ?? 'after'
          )
          break
        case 'move': {
          const [start, end] = range(single(next.html, requireString('selector')))
          const [target] = range(single(next.html, requireString('target')))
          if (target >= start && target < end)
            throw new PagePatchError('invalid_move', 'Cannot move an element into itself or its descendant.')
          const source = next.html.slice(start, end)
          // Mark the destination before removing the source so selectors stay valid for both steps.
          const marker = `<!--karma-move-${pageHash(source)}-${index}-->`
          const marked = insertAt(next.html, op.target, marker, op.position ?? 'after')
          const from = marked.indexOf(marker) <= start ? start + marker.length : start
          next.html = (marked.slice(0, from) + marked.slice(from + source.length)).replace(
            marker,
            () => source
          )
          break
        }
        case 'set_text':
        case 'set_html': {
          const node = single(next.html, requireString('selector'))
          const inner = innerRange(next.html, node)
          if (!inner)
            throw new PagePatchError(
              'invalid_text_target',
              `${op.op} requires an element with an explicit closing tag.`
            )
          const value = op.op === 'set_text' ? escapedText(requireString('text')) : requireString('html')
          next.html = next.html.slice(0, inner[0]) + value + next.html.slice(inner[1])
          break
        }
        case 'set_attrs': {
          if (!isRecord(op.attrs))
            throw new PagePatchError('missing_field', 'set_attrs: attrs object required.')
          const node = single(next.html, requireString('selector'))
          const attrs = { ...node.attribs }
          for (const [key, value] of Object.entries(op.attrs)) {
            if (!/^[\w:.@-]+$/.test(key))
              throw new PagePatchError('invalid_attribute', `Unsupported attribute name: ${key}`)
            if (value === null) delete attrs[key]
            else if (typeof value === 'string') attrs[key] = value
            else throw new PagePatchError('invalid_attribute', 'Attribute values must be strings or null.')
          }
          next.html = withAttributes(next.html, node, attrs)
          break
        }
        case 'set_style': {
          if (!isRecord(op.style))
            throw new PagePatchError('missing_field', 'set_style: style object required.')
          const selector = requireString('selector')
          // Style edits never reorder nodes. Keep attributes current for subsequent
          // selectors, then splice all changed opening tags in a single pass.
          batch ??= { nodes: elements(next.html), positions: new WeakMap(), edits: new Map() }
          const node = single(next.html, selector, batch)
          const declarations = styleDeclarations(node.attribs.style ?? '')
          for (const [property, value] of Object.entries(op.style)) {
            if (!/^-{0,2}[a-zA-Z_][\w-]*$/.test(property))
              throw new PagePatchError('invalid_style', `Unsupported style property: ${property}`)
            const name = property.startsWith('--') ? property : property.toLowerCase()
            if (value === null) declarations.delete(name)
            else if (typeof value === 'string' && value.trim() && !/[;{}]/.test(value))
              declarations.set(name, value.trim())
            else
              throw new PagePatchError(
                'invalid_style',
                'Style values must be non-empty strings without ";", "{" or "}", or null to remove.'
              )
          }
          const style = [...declarations].map(([name, value]) => `${name}: ${value}`).join('; ')
          node.attribs = withOptional(node.attribs, 'style', style)
          const edit = openingEdit(next.html, node, node.attribs)
          const previous = batch.edits.get(node)?.text ?? next.html.slice(edit.start, edit.end)
          batch.edits.set(node, edit)
          results.push({ i: index, op: op.op, changed: previous !== edit.text })
          if (operations[index + 1]?.op !== 'set_style') {
            next.html = applyStyleBatch(next.html, batch)
            batch = undefined
          }
          continue
        }
        case 'set_class': {
          const tokens = (name: 'add' | 'remove') => {
            const value = op[name] ?? []
            if (
              !Array.isArray(value) ||
              value.some((token) => typeof token !== 'string' || !token || /\s/.test(token))
            )
              throw new PagePatchError('invalid_class', `set_class: ${name} must be an array of class names.`)
            return value as string[]
          }
          const add = tokens('add')
          const remove = tokens('remove')
          if (!add.length && !remove.length)
            throw new PagePatchError('missing_field', 'set_class: add or remove required.')
          const node = single(next.html, requireString('selector'))
          const classes = (node.attribs.class ?? '')
            .split(/\s+/)
            .filter((token) => token && !remove.includes(token))
          for (const token of add) if (!classes.includes(token)) classes.push(token)
          next.html = withAttributes(next.html, node, withOptional(node.attribs, 'class', classes.join(' ')))
          break
        }
        case 'duplicate': {
          const [start, end] = range(single(next.html, requireString('selector')))
          // Ids must stay unique, so the copy carries none.
          let clone = next.html.slice(start, end)
          for (const node of elements(clone)
            .filter((element) => Object.hasOwn(element.attribs, 'id'))
            .sort((a, b) => b.startIndex! - a.startIndex!)) {
            const { id: _id, ...attrs } = node.attribs
            clone = withAttributes(clone, node, attrs)
          }
          next.html = next.html.slice(0, end) + clone + next.html.slice(end)
          break
        }
        case 'wrap': {
          const [start, end] = range(single(next.html, requireString('selector')))
          const wrapper = requireString('html').trim()
          const roots = parse(wrapper).children.filter(
            (child) => isElement(child) || ('data' in child && String(child.data).trim())
          )
          const root = roots.length === 1 && isElement(roots[0]) ? (roots[0] as Element) : null
          const inner =
            root && range(root)[0] === 0 && range(root)[1] === wrapper.length
              ? innerRange(wrapper, root)
              : null
          if (!root || !inner || root.children.length)
            throw new PagePatchError(
              'invalid_wrapper',
              'wrap: html must be one empty element with a closing tag, for example <div class="x"></div>.'
            )
          next.html =
            next.html.slice(0, start) +
            wrapper.slice(0, inner[0]) +
            next.html.slice(start, end) +
            wrapper.slice(inner[1]) +
            next.html.slice(end)
          break
        }
        case 'unwrap': {
          const node = single(next.html, requireString('selector'))
          const [start, end] = range(node)
          const inner = innerRange(next.html, node)
          if (!inner)
            throw new PagePatchError(
              'invalid_child_target',
              'unwrap requires an element with an explicit closing tag.'
            )
          next.html = next.html.slice(0, start) + next.html.slice(inner[0], inner[1]) + next.html.slice(end)
          break
        }
        case 'edit': {
          const target = part()
          const find = requireString('find')
          const replacement = requireString('replace')
          if (target === 'html' && typeof op.selector === 'string') {
            const [start, end] = range(single(next.html, op.selector))
            next.html =
              next.html.slice(0, start) +
              replaceLiteral(next.html.slice(start, end), find, replacement, op.all === true, op.selector) +
              next.html.slice(end)
          } else next[target] = replaceLiteral(next[target], find, replacement, op.all === true, target)
          break
        }
        case 'append': {
          const target = part()
          const value = requireString('text')
          next[target] += (next[target] && target !== 'html' ? '\n' : '') + value
          break
        }
        case 'set':
          next[part()] = requireString('text')
          break
        case 'import': {
          // A complete HTML file replaces the whole source; its inline scripts stay in the markup.
          const imported = splitHtmlDocument(requireString('document'))
          next.html = imported.html
          next.css = imported.css
          next.js = imported.js
          break
        }
        default:
          throw new PagePatchError(
            'unknown_operation',
            `Unknown page operation: ${op.op}. Supported: ${PAGE_OPERATIONS.join(', ')}.`
          )
      }
      results.push({
        i: index,
        op: op.op,
        changed: next.html !== before.html || next.css !== before.css || next.js !== before.js
      })
    } catch (error) {
      if (error instanceof PagePatchError) throw new PagePatchError(error.code, error.message, index)
      throw error
    }
  }
  if (next.css !== document.css) {
    try {
      postcss.parse(next.css)
    } catch (error) {
      throw new PagePatchError('invalid_css', error instanceof Error ? error.message : 'Invalid CSS')
    }
  }
  const changedParts = PARTS.filter((name) => next[name] !== document[name])
  return {
    document: { ...document, ...createPageSource(next) } as PageSource,
    results,
    changed: changedParts.length > 0,
    changedParts
  }
}

// --- Validation, outline, search -------------------------------------------------------------

export function validatePageDocument(document: PageSource) {
  const issues: PageIssue[] = []
  const nodes = elements(document.html)
  const ids = countIds(nodes)
  for (const [id, count] of ids)
    if (count > 1)
      issues.push({
        code: 'duplicate_id',
        severity: 'warning',
        message: `Duplicate id: ${id} (${count} elements). Selectors and anchors resolve to the first.`,
        selector: `#${id}`
      })
  for (const node of nodes) {
    if (node.name === 'img' && !Object.hasOwn(node.attribs, 'alt'))
      issues.push({
        code: 'image_alt_missing',
        severity: 'warning',
        message: 'Image needs alt text (empty for decorative media).',
        selector: uniqueSelector(node, ids)
      })
  }
  try {
    postcss.parse(document.css)
  } catch (error) {
    issues.push({
      code: 'invalid_css',
      severity: 'error',
      message: error instanceof Error ? error.message : 'Invalid CSS'
    })
  }
  return {
    valid: !issues.some((issue) => issue.severity === 'error'),
    issueCount: issues.length,
    issues: issues.slice(0, 40),
    truncated: issues.length > 40,
    htmlLength: document.html.length,
    cssLength: document.css.length,
    jsLength: document.js.length
  }
}

/** Compact structural index. `s` selector (unique), `t` tag, `d` depth, `n` source length,
 * `x` content hash, `c` child element count, `h` heading or leading text.
 */
export function buildPageOutline(
  document: Pick<PageSource, 'html' | 'css' | 'js'>,
  options: { under?: string; depth?: number; offset?: number; limit?: number } = {}
) {
  const depth = Math.min(Math.max(options.depth ?? 2, 1), 8)
  const offset = Math.max(options.offset ?? 0, 0)
  const limit = Math.min(Math.max(options.limit ?? 60, 1), 200)
  const tree = parse(document.html)
  const all = DomUtils.findAll((node) => isElement(node), tree.children) as Element[]
  const ids = countIds(all)
  const root = options.under ? single(document.html, options.under) : null
  const start = root
    ? (all.find((node) => node.startIndex === root.startIndex && node.name === root.name) ?? null)
    : null
  const collected: PageOutlineNode[] = []
  const visit = (parent: { children?: Node[] }, level: number) => {
    for (const node of elementChildren(parent)) {
      if (OUTLINE_SKIP.has(node.name.toLowerCase())) continue
      const [from, to] = range(node)
      const children = elementChildren(node).filter((child) => !OUTLINE_SKIP.has(child.name.toLowerCase()))
      const headingNode = /^h[1-6]$/.test(node.name)
        ? node
        : DomUtils.findOne((child) => /^h[1-6]$/.test(child.name), node.children)
      const label = (
        headingNode ? DomUtils.textContent(headingNode) : children.length ? '' : DomUtils.textContent(node)
      )
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 80)
      collected.push({
        s: uniqueSelector(node, ids),
        t: node.name,
        d: level,
        n: to - from,
        x: pageHash(document.html.slice(from, to)),
        c: children.length,
        ...(label ? { h: label } : {})
      })
      if (level < depth) visit(node, level + 1)
    }
  }
  visit(start ?? tree, 1)
  const nodes = collected.slice(offset, offset + limit)
  return {
    html: { n: document.html.length, x: pageHash(document.html) },
    css: { n: document.css.length, x: pageHash(document.css) },
    js: { n: document.js.length, x: pageHash(document.js) },
    ...(options.under ? { under: options.under } : {}),
    depth,
    total: collected.length,
    offset,
    next: offset + nodes.length < collected.length ? offset + nodes.length : null,
    nodes
  }
}

/** Literal search across one part. HTML hits carry the smallest enclosing element's selector. */
export function searchPageSource(
  document: Pick<PageSource, 'html' | 'css' | 'js'>,
  query: string,
  options: { part?: PagePart; limit?: number; context?: number } = {}
) {
  const part = options.part ?? 'html'
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100)
  const context = Math.min(Math.max(options.context ?? 40, 0), 200)
  const source = document[part]
  const hits: Array<{ at: number; line: number; text: string; s?: string }> = []
  if (!query) return { part, total: 0, hits }
  const nodes = part === 'html' ? elements(source) : []
  const ids = countIds(nodes)
  let total = 0
  for (let at = source.indexOf(query); at !== -1; at = source.indexOf(query, at + query.length)) {
    total++
    if (hits.length >= limit) continue
    let owner: Element | null = null
    for (const node of nodes) {
      if (
        node.startIndex == null ||
        node.endIndex == null ||
        node.startIndex > at ||
        node.endIndex + 1 < at + query.length
      )
        continue
      if (!owner || node.startIndex >= owner.startIndex!) owner = node
    }
    hits.push({
      at,
      line: source.slice(0, at).split('\n').length,
      text: source.slice(Math.max(0, at - context), at + query.length + context),
      ...(owner ? { s: uniqueSelector(owner, ids) } : {})
    })
  }
  return { part, total, hits }
}

const TEXT_SKIP = new Set([
  'script',
  'style',
  'template',
  'noscript',
  'head',
  'title',
  'svg',
  'iframe',
  'object',
  'canvas'
])
const TEXT_BLOCK = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'dd',
  'details',
  'dialog',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'summary',
  'table',
  'tr',
  'ul',
  'video',
  'audio',
  'button',
  'option'
])

/** The words a visitor reads, at a fraction of the markup's size: no tags, scripts or styles; block
 * elements separated by newlines; images as `[image: alt]`; links as `text (href)`.
 * With a selector, only that element; `null` when it matches nothing.
 */
export function pageText(html: string, selector?: string): string | null {
  let roots: Node[]
  if (selector) {
    const matches = selectedIn(elements(html), selector)
    if (!matches.length) return null
    if (matches.length > 1)
      throw new PagePatchError(
        'ambiguous_selector',
        `Selector ${selector} matched ${matches.length} elements; exactly one is required.`
      )
    roots = [matches[0]]
  } else roots = parse(html).children as Node[]
  let output = ''
  const visit = (node: Node) => {
    if (!isElement(node)) {
      if (node.type === 'text') output += (node as unknown as { data: string }).data.replace(/\s+/g, ' ')
      return
    }
    const name = node.name.toLowerCase()
    if (TEXT_SKIP.has(name)) return
    if (name === 'br') {
      output += '\n'
      return
    }
    if (name === 'img') {
      const alt = (node.attribs.alt ?? '').replace(/\s+/g, ' ').trim()
      output += alt ? `[image: ${alt}]` : '[image]'
      return
    }
    const block = TEXT_BLOCK.has(name) || name === 'td' || name === 'th'
    if (block) output += name === 'td' || name === 'th' ? ' ' : '\n'
    const before = output.length
    ;(node.children as Node[]).forEach(visit)
    const href = name === 'a' ? (node.attribs.href ?? '').trim() : ''
    if (href && !href.startsWith('#') && !/^javascript:/i.test(href))
      output += output.slice(before).trim() ? ` (${href})` : href
    if (block && name !== 'td' && name !== 'th') output += '\n'
  }
  roots.forEach(visit)
  return output
    .split('\n')
    .map((line) => line.replace(/ {2,}/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
}

// --- Import ----------------------------------------------------------------------------------

/** Splits a pasted HTML file (or fragment) into page source. `<style>` blocks become `css`;
 * head stylesheets/scripts are kept at the top of the body markup; everything else in `<head>` is dropped.
 */
export function splitHtmlDocument(source: string): { html: string; css: string; js: string } {
  const tree = parse(source)
  const all = DomUtils.findAll((node) => isElement(node), tree.children) as Element[]
  const head = all.find((node) => node.name === 'head') ?? null
  const body = all.find((node) => node.name === 'body') ?? null
  const within = (node: Element, ancestor: Element | null) => {
    for (let current: Element | null = node; current; current = parentElement(current))
      if (current === ancestor) return true
    return false
  }
  const css: string[] = []
  const removed: Array<[number, number]> = []
  for (const node of all) {
    if (node.name !== 'style' || all.some((ancestor) => ancestor.name === 'svg' && within(node, ancestor)))
      continue
    css.push(DomUtils.textContent(node).trim())
    removed.push(range(node))
  }
  const slice = (from: number, to: number) => {
    let output = ''
    let cursor = from
    for (const [start, end] of removed
      .filter(([start, end]) => start >= from && end <= to)
      .sort((a, b) => a[0] - b[0])) {
      output += source.slice(cursor, start)
      cursor = end
    }
    return output + source.slice(cursor, to)
  }
  const carried = head
    ? elementChildren(head)
        .filter(
          (node) =>
            node.name === 'script' ||
            (node.name === 'link' && /stylesheet|preconnect|preload/i.test(node.attribs.rel ?? ''))
        )
        .map((node) => source.slice(...range(node)))
        .join('\n')
    : ''
  let html: string
  if (body) {
    const inner = innerRange(source, body) ?? [openingTagEnd(source, range(body)[0]), range(body)[1]]
    html = slice(inner[0], inner[1])
    const attrs = Object.entries(body.attribs)
      .map(([key, value]) => ` ${key}="${escapedAttr(value)}"`)
      .join('')
    if (attrs) html = `<div${attrs}>${html}</div>`
  } else {
    const top = (tree.children as Node[]).filter(
      (node) => isElement(node) && !['html', 'head'].includes((node as Element).name)
    ) as Element[]
    html = top.length ? slice(range(top[0])[0], range(top.at(-1)!)[1]) : head ? '' : slice(0, source.length)
    if (!top.length && !head) html = slice(0, source.length)
  }
  return {
    html: [carried, html.trim()].filter(Boolean).join('\n'),
    css: css.filter(Boolean).join('\n\n'),
    js: ''
  }
}
