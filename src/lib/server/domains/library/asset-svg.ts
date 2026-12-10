import { Parser } from 'htmlparser2'

const elements = new Set([
  'svg',
  'g',
  'defs',
  'symbol',
  'use',
  'title',
  'desc',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'clipPath',
  'mask',
  'linearGradient',
  'radialGradient',
  'stop',
  'pattern',
  'marker'
])
const attributes = new Set([
  'xmlns',
  'xmlns:xlink',
  'version',
  'id',
  'class',
  'width',
  'height',
  'viewBox',
  'preserveAspectRatio',
  'x',
  'y',
  'x1',
  'x2',
  'y1',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'fx',
  'fy',
  'fr',
  'd',
  'points',
  'pathLength',
  'transform',
  'fill',
  'fill-opacity',
  'fill-rule',
  'clip-rule',
  'clip-path',
  'clipPathUnits',
  'mask',
  'maskUnits',
  'maskContentUnits',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-opacity',
  'vector-effect',
  'paint-order',
  'opacity',
  'display',
  'visibility',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientUnits',
  'gradientTransform',
  'spreadMethod',
  'patternUnits',
  'patternContentUnits',
  'patternTransform',
  'marker-start',
  'marker-mid',
  'marker-end',
  'refX',
  'refY',
  'markerWidth',
  'markerHeight',
  'markerUnits',
  'orient',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'letter-spacing',
  'text-anchor',
  'dominant-baseline',
  'dx',
  'dy',
  'rotate',
  'textLength',
  'lengthAdjust',
  'color',
  'role',
  'aria-label',
  'aria-labelledby',
  'aria-hidden',
  'href',
  'xlink:href',
  'xml:space'
])
const svgNamespace = 'http://www.w3.org/2000/svg'
const xLinkNamespace = 'http://www.w3.org/1999/xlink'
const fragment = /^#[a-z_][a-z0-9_.:-]*$/iu
const paintReference = /^url\(\s*(['"]?)(#[a-z_][a-z0-9_.:-]*)\1\s*\)$/iu

function allowedAttribute(name: string, value: string) {
  if (!attributes.has(name)) return false
  if (name === 'xmlns') return value === svgNamespace
  if (name === 'xmlns:xlink') return value === xLinkNamespace
  if (name === 'href' || name === 'xlink:href') return fragment.test(value)
  return !/\\|url\s*\(/iu.test(value) || paintReference.test(value)
}

export function isStaticSvg(data: Uint8Array) {
  let source: string
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    return false
  }
  if (!/^\s*<(?:\?xml\b|!--|svg\b)/u.test(source) || /[\0-\x08\x0b\x0c\x0e-\x1f]/u.test(source)) return false
  const reject = () => {
    throw new Error('Unsupported SVG markup')
  }
  let depth = 0
  let count = 0
  let sawDeclaration = false
  const parser = new Parser(
    {
      onopentag(name, attribs, implied) {
        if (
          implied ||
          !elements.has(name) ||
          depth >= 128 ||
          count >= 20000 ||
          (!depth && (count > 0 || name !== 'svg' || attribs.xmlns !== svgNamespace)) ||
          !Object.entries(attribs).every(([key, value]) => allowedAttribute(key, value))
        )
          reject()
        depth++
        count++
      },
      onclosetag(_name, implied) {
        // XML self-closing syntax shares this callback with implicitly closed tags.
        if (!depth || (implied && source[parser.endIndex - 1] !== '/')) reject()
        depth--
      },
      ontext(value) {
        if (!depth && value.trim()) reject()
      },
      onprocessinginstruction(name, value) {
        if (
          name !== '?xml' ||
          sawDeclaration ||
          count ||
          !/^\?xml\s+version=(["'])1\.0\1(?:\s+encoding=(["'])utf-8\2)?(?:\s+standalone=(["'])(?:yes|no)\3)?\s*$/iu.test(
            value
          )
        )
          reject()
        sawDeclaration = true
      }
    },
    { xmlMode: true }
  )
  try {
    parser.end(source)
    return count > 0 && depth === 0
  } catch {
    return false
  }
}
