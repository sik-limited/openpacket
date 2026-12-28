import { elementSource } from '../../karma/page-document.ts'

export type ProjectAsset = { hash: string; name: string; mime: string; size: number }

export function assetReference(hash: string) {
  return `asset://${hash}`
}

function fontCss(hash: string, wholePage = false) {
  const family = `"Portfolio asset ${hash}"`
  const selector = wholePage ? 'body, body :where(*)' : 'body'
  const priority = wholePage ? ' !important' : ''
  return `@font-face {
  font-family: ${family};
  src: url("${assetReference(hash)}");
  font-display: swap;
}
${selector} {
  font-family: ${family}, system-ui, sans-serif${priority};
}`
}

export function assetCode(asset: ProjectAsset) {
  if (asset.mime.startsWith('font/')) return fontCss(asset.hash)
  return mediaHtml(asset)
}

function mediaHtml(asset: ProjectAsset, style = '') {
  const reference = assetReference(asset.hash)
  const attributes = style ? ` style="${style}"` : ''
  if (asset.mime.startsWith('video/')) return `<video src="${reference}" data-frame="0" muted playsinline${attributes}></video>`
  return `<img src="${reference}" alt=""${attributes}>`
}

function pageFont(hash: string) {
  return `/* openpacket:page-font ${hash} */\n${fontCss(hash, true)}`
}

export function applyFontOperation(css: string, hash: string) {
  const next = pageFont(hash)
  // Replace a byte-for-byte generated block only, leaving authored declarations intact.
  const stamps = css.matchAll(/^\/\* openpacket:page-font ([a-f0-9]{64}) \*\/$/gm)
  for (const [, currentHash] of stamps) {
    const current = pageFont(currentHash)
    if (!css.includes(current)) continue
    if (currentHash === hash) return undefined
    return { op: 'edit', part: 'css', find: current, replace: next, all: true }
  }
  return { op: 'append', part: 'css', text: next }
}

export function insertMediaOperation(html: string, asset: ProjectAsset) {
  const attribute = 'data-openpacket-media'
  const selector = `div[${attribute}="inserted"]`
  const item = mediaHtml(asset, 'display:block;flex:0 1 auto;min-inline-size:0;max-inline-size:40%;max-block-size:100%;inline-size:auto;block-size:auto;object-fit:contain')
  if (elementSource(html, selector)) return { op: 'insert', selector, position: 'append', html: `\n${item}` }
  const placement = 'position:fixed;inset-inline:4%;inset-block-end:4%;block-size:36%;display:flex;align-items:flex-end;justify-content:flex-end;gap:1%;pointer-events:none;z-index:1'
  return { op: 'append', part: 'html', text: `\n<div ${attribute}="inserted" style="${placement}">\n${item}\n</div>` }
}
