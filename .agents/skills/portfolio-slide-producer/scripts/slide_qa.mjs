#!/usr/bin/env node
// Render HTML/CSS slides with a headless browser and check them against layout and copy rules.
//
// Input: JSONL, one slide per line: {"name", "html", "css", "title"} (title is optional; extra keys are ignored).
// Usage:
//   node slide_qa.mjs SLIDES.jsonl [--out DIR] [--scale 0.5] [--width 1920 --height 1080]
//        [--sizes 14,18,22,26,48] [--exempt ".mini,.fx"] [--root ".slide"]
//        [--assets DIR] [--banned banned.json] [--sheet sheet.png] [--json] [--no-render]
//        [--cover-when-missing ".eyebrow"] [--pins ".pin"] [--frames ".win,.phone"] [--gutter 24]
//        [--cards ".card,.tile"] [--copy-out copy.txt]
//
// Checks on every text element outside --exempt:
//   글자 크기     font size not in --sizes
//   글자가 잘림   a line of its text runs past the nearest box that clips it (the element itself or an ancestor with
//                overflow-x or overflow-y not visible) or past the slide root, on any of the four sides (1px tolerance).
//                A nowrap title that runs off the slide is reported here.
//   짧은 마지막 줄, 두 줄 제목 (h1 without <br> that wraps),
//   제목이 칸을 넘침 (a nowrap h1 that runs past its own box but not off the slide)
// Text inside --exempt (drawn product UI) skips all of these, clipping included.
// --cards SEL (default ".card,.tile") flags a card whose content ends more than 120px above its bottom edge.
// --assets DIR resolves asset://<64-hex> references from DIR/<first two hex>/<hash> (OpenPacket layout)
//              or DIR/<hash>. Unresolved references are left as they are.
// --cover-when-missing SEL treats a slide whose root has no SEL as a cover: only clipped text is checked.
// --pins SEL flags numbered pins that cover text. --frames SEL flags device/window frames that end within
//   --gutter px of a slide edge on either side (a crop must cross the edge clearly, an inset must keep the gutter).
// --banned FILE is a JSON array, either [regex, label] pairs or copy_audit.py rule objects
//   [{"id", "label", "regex", "titles_only", "fail"}]. Each rule is checked per line of slide copy (outside --exempt);
//   titles_only rules only against h1, "fail": false rules give a warning. A missing label shows the regex.
// --copy-out FILE writes the slide copy (outside --exempt) in the format copy_audit.py reads:
//   === <slide name>
//   [title] <title from the JSONL>
//   [h1] ... one line per block of text, labelled with its tag (h1-h6, p, b, strong, li, dt, dd, th, td,
//            figcaption, caption, label, blockquote, small, em; anything else as p), whitespace collapsed.
//   Works with --no-render.
// --sheet FILE needs --out DIR and rendering (not with --no-render).
// Exit code: 0 when no slide has a problem, 1 otherwise, 2 for bad arguments or input. Warnings do not fail.
//
// Needs the `playwright` package. If its bundled browser is not installed, the system Chrome is used.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'

const die = (msg) => {
  console.error(msg)
  process.exit(2)
}
const args = process.argv.slice(2)
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback
}
const flag = (name) => args.includes(`--${name}`)
const input = args.find((a, i) => !a.startsWith('--') && (i === 0 || !args[i - 1].startsWith('--') || ['json', 'no-render'].includes(args[i - 1].slice(2))))
if (!input) {
  console.error('usage: node slide_qa.mjs SLIDES.jsonl [--out DIR] [--sizes 14,18,22,26,48] [--exempt ".mini"] [--assets DIR] [--sheet sheet.png] [--cards ".card,.tile"] [--copy-out copy.txt] [--json]')
  process.exit(2)
}
const out = opt('out', null)
const scale = Number(opt('scale', '0.5'))
const width = Number(opt('width', '1920'))
const height = Number(opt('height', '1080'))
const sizes = opt('sizes', '14,18,22,26,48').split(',').map(Number)
const exempt = opt('exempt', '.mini, .fx')
const rootSel = opt('root', '.slide')
const assetDir = opt('assets', null)
const sheet = opt('sheet', null)
const coverSel = opt('cover-when-missing', null)
const pinSel = opt('pins', null)
const frameSel = opt('frames', null)
const gutter = Number(opt('gutter', '24'))
const cardSel = opt('cards', '.card,.tile')
const copyOut = opt('copy-out', null)
const asJson = flag('json')
const render = !flag('no-render')

if (sheet && !render) die('--sheet는 --no-render와 함께 쓸 수 없습니다: 묶음 그림을 만들려면 장마다 PNG를 그려야 합니다.')
if (sheet && !out) die('--sheet에는 --out DIR이 필요합니다: 장마다 그린 PNG를 그 폴더에 두고 모아 붙입니다.')
if (!existsSync(input)) die(`입력 파일이 없습니다: ${input}`)

// --banned: [["regex", "label"], ...] or copy_audit.py rule objects [{"id", "label", "regex", "titles_only", "fail"}, ...]
const loadBanned = (file) => {
  if (!existsSync(file)) die(`--banned 파일이 없습니다: ${file}`)
  let raw
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    die(`--banned 파일을 JSON으로 읽지 못했습니다: ${file} (${e.message})`)
  }
  if (!Array.isArray(raw)) die(`--banned 파일은 배열이어야 합니다: ${file}`)
  return raw.map((r, i) => {
    const o = Array.isArray(r) ? { regex: r[0], label: r[1] } : typeof r === 'string' ? { regex: r } : r || {}
    if (typeof o.regex !== 'string' || !o.regex) die(`--banned ${i + 1}번째 항목에 정규식이 없습니다: ${JSON.stringify(r)}`)
    let re
    try {
      re = new RegExp(o.regex)
    } catch (e) {
      die(`--banned ${i + 1}번째 정규식을 읽지 못했습니다: ${o.regex} (${e.message})`)
    }
    const label = (typeof o.label === 'string' && o.label) || o.regex
    return { re, label: o.id ? `${o.id} ${label}` : label, titlesOnly: !!o.titles_only, fail: o.fail !== false }
  })
}
const banned = opt('banned', null) ? loadBanned(opt('banned')) : []

let chromium
try {
  ;({ chromium } = await import('playwright'))
} catch {
  const require = createRequire(join(process.cwd(), 'package.json'))
  ;({ chromium } = require('playwright'))
}

const mime = (buf) => {
  const head = buf.subarray(0, 12).toString('latin1')
  if (buf[0] === 0x89) return 'image/png'
  if (buf[0] === 0xff) return 'image/jpeg'
  if (head.startsWith('RIFF')) return 'image/webp'
  if (head.startsWith('wOF2')) return 'font/woff2'
  if (head.startsWith('wOFF')) return 'font/woff'
  if (head.includes('<svg') || head.includes('<?xml')) return 'image/svg+xml'
  return 'application/octet-stream'
}
const cache = new Map()
const inline = (text) =>
  !assetDir
    ? text
    : text.replace(/asset:\/\/([0-9a-f]{64})/g, (m, h) => {
        if (!cache.has(h)) {
          const p = [join(assetDir, h.slice(0, 2), h), join(assetDir, h)].find(existsSync)
          if (!p) return m
          const buf = readFileSync(p)
          cache.set(h, `data:${mime(buf)};base64,${buf.toString('base64')}`)
        }
        return cache.get(h)
      })

const slides = readFileSync(input, 'utf8').trim().split('\n').filter(Boolean).map((l, i) => {
  try {
    return JSON.parse(l)
  } catch (e) {
    return die(`JSONL ${i + 1}번째 줄을 읽지 못했습니다: ${input} (${e.message})`)
  }
})
if (!slides.length) die('검사할 슬라이드가 없습니다.')
const names = new Set()
for (const [i, slide] of slides.entries()) {
  if (!slide || typeof slide.html !== 'string' || (slide.css != null && typeof slide.css !== 'string'))
    die(`JSONL ${i + 1}번째 줄의 html과 css를 확인하세요.`)
  if (typeof slide.name !== 'string' || !slide.name.trim() || /[/\\\x00-\x1f]/.test(slide.name))
    die(`JSONL ${i + 1}번째 줄에 유효한 슬라이드 이름이 필요합니다.`)
  if (names.has(slide.name)) die(`슬라이드 이름이 중복됩니다. ${slide.name}`)
  names.add(slide.name)
}
const browser = await chromium.launch(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' })
// QA reads static HTML/CSS and local assets. Keep every render, including the sheet, offline.
const context = await browser.newContext({
  viewport: { width, height }, deviceScaleFactor: scale, offline: true,
  javaScriptEnabled: false, serviceWorkers: 'block', acceptDownloads: false
})
await context.route('**/*', (route) => route.abort())
const page = await context.newPage()
if (out) mkdirSync(out, { recursive: true })
const results = []
const copy = []
for (const s of slides) {
  await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#fff}${inline(s.css || '')}</style></head><body>${inline(s.html)}</body></html>`, { waitUntil: 'load' })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(60)
  const found = await page.evaluate(({ sizes, exempt, rootSel, coverSel, pinSel, frameSel, gutter, cardSel }) => {
    const problems = [], warnings = []
    const root = document.querySelector(rootSel) || document.querySelector('section') || document.body.firstElementChild
    if (!root) return { problems: ['슬라이드 루트 요소 없음'], warnings, lines: [], cover: false }
    const cover = !!coverSel && !root.querySelector(coverSel)
    const bounds = root.getBoundingClientRect()
    const name = (el) => `“${el.textContent.trim().replace(/\s+/g, ' ').slice(0, 30)}”`
    const inExempt = (el) => !!(exempt && el.closest(exempt))
    const desc = (el) => (el === root ? '슬라이드' : el.tagName.toLowerCase() + [...el.classList].map((c) => `.${c}`).join(''))
    // padding box: where an element with overflow other than visible cuts its content
    const padBox = (a) => {
      const r = a.getBoundingClientRect(), st = getComputedStyle(a)
      const k = a.offsetWidth ? r.width / a.offsetWidth : 1
      return { left: r.left + parseFloat(st.borderLeftWidth) * k, right: r.right - parseFloat(st.borderRightWidth) * k, top: r.top + parseFloat(st.borderTopWidth) * k, bottom: r.bottom - parseFloat(st.borderBottomWidth) * k }
    }
    const rootBox = padBox(root)
    const clipperOf = (el) => {
      for (let a = el; a && a !== root; a = a.parentElement) {
        const st = getComputedStyle(a)
        if (st.overflowX !== 'visible' || st.overflowY !== 'visible') return a
      }
      return root
    }
    const SIDE = { left: '왼쪽', right: '오른쪽', top: '위', bottom: '아래' }
    if (root.querySelector('img')) warnings.push(`이미지 ${root.querySelectorAll('img').length}개: 화면 캡처인지 확인`)
    for (const el of root.querySelectorAll('*')) {
      if (el.closest('svg, style, script')) continue
      const own = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim())
      if (!own.length) continue
      const box = el.getBoundingClientRect()
      if (!box.width) continue
      const exemptEl = inExempt(el)
      const isExempt = cover || exemptEl
      const size = parseFloat(getComputedStyle(el).fontSize)
      if (!isExempt && !sizes.includes(size) && !el.closest('[data-specimen]')) problems.push(`글자 크기 ${size}px ${name(el)}`)
      let cut = false
      if (!exemptEl && getComputedStyle(el).visibility !== 'hidden') {
        // every line of the element's own text must sit inside the nearest clipping box and inside the slide
        const holder = clipperOf(el)
        const hb = padBox(holder)
        const lim = {
          left: Math.max(hb.left, rootBox.left), right: Math.min(hb.right, rootBox.right),
          top: Math.max(hb.top, rootBox.top), bottom: Math.min(hb.bottom, rootBox.bottom),
        }
        let worst = null
        for (const n of own) {
          const range = document.createRange()
          range.selectNodeContents(n)
          for (const b of range.getClientRects()) {
            if (!b.width || !b.height) continue
            const over = { left: lim.left - b.left, right: b.right - lim.right, top: lim.top - b.top, bottom: b.bottom - lim.bottom }
            for (const [side, d] of Object.entries(over)) if (d > 1 && (!worst || d > worst.d)) worst = { side, d }
          }
        }
        if (worst) {
          cut = true
          const atSlide = holder === root || lim[worst.side] === rootBox[worst.side]
          problems.push(`글자가 잘림 ${name(el)} (${atSlide ? '슬라이드' : desc(holder)} ${SIDE[worst.side]} 가장자리 밖 ${Math.round(worst.d)}px)`)
        }
      }
      if (isExempt) continue
      const range = document.createRange()
      range.selectNodeContents(el)
      const lines = []
      for (const r of range.getClientRects()) {
        const line = lines.find((l) => Math.abs(l.y - (r.top + r.bottom) / 2) < size / 2)
        if (line) Object.assign(line, { l: Math.min(line.l, r.left), r: Math.max(line.r, r.right) })
        else lines.push({ y: (r.top + r.bottom) / 2, l: r.left, r: r.right })
      }
      const last = lines.at(-1)
      if (lines.length > 1 && last.r - last.l < size * 3.2) problems.push(`짧은 마지막 줄 ${name(el)}`)
      if (el.tagName === 'H1' && !el.querySelector('br') && lines.length > 1) problems.push(`두 줄 제목 ${name(el)}`)
      // a nowrap title that runs past its own column but stays on the slide is not clipped, but it does not fit either
      const spill = el.tagName === 'H1' && !cut ? Math.max(0, ...lines.map((l) => Math.max(l.r - box.right, box.left - l.l))) : 0
      if (spill > 1) problems.push(`제목이 칸을 넘침 ${name(el)} (${Math.round(spill)}px)`)
    }
    // empty space under a card: from the lowest painted content (text, images, boxes with a fill, border or shadow)
    // to the card's bottom edge. A layer that covers most of the card is a background, not content.
    const REPLACED = new Set(['IMG', 'svg', 'SVG', 'VIDEO', 'CANVAS', 'IFRAME', 'PICTURE', 'INPUT', 'TEXTAREA', 'SELECT'])
    const contentBottom = (card) => {
      const cb = card.getBoundingClientRect()
      let bottom = -Infinity
      const walker = document.createTreeWalker(card, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        let rects
        if (n.nodeType === 3) {
          if (!n.textContent.trim()) continue
          const r = document.createRange()
          r.selectNodeContents(n)
          rects = [...r.getClientRects()]
        } else {
          if (n.closest('svg') && n.tagName.toLowerCase() !== 'svg') continue
          const st = getComputedStyle(n)
          if (st.visibility === 'hidden' || st.display === 'none') continue
          const paints = REPLACED.has(n.tagName) || st.backgroundImage !== 'none' || !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(st.backgroundColor) ||
            parseFloat(st.borderTopWidth) + parseFloat(st.borderBottomWidth) > 0 || st.boxShadow !== 'none'
          if (!paints) continue
          const b = n.getBoundingClientRect()
          if (b.width * b.height >= 0.9 * cb.width * cb.height) continue
          rects = [b]
        }
        for (const b of rects) if (b.width && b.height) bottom = Math.max(bottom, Math.min(b.bottom, cb.bottom))
      }
      return bottom
    }
    if (!cover && cardSel) {
      for (const card of root.querySelectorAll(cardSel)) {
        if (inExempt(card)) continue
        const bottom = contentBottom(card)
        if (bottom === -Infinity) continue
        const gap = card.getBoundingClientRect().bottom - bottom
        if (gap > 120) problems.push(`카드 아래 빈 공간 ${Math.round(gap)}px ${name(card)}`)
      }
    }
    if (pinSel) {
      const texts = []
      for (const el of root.querySelectorAll('*')) {
        if (el.closest('svg, style, script') || el.matches(pinSel) || el.closest(pinSel)) continue
        for (const n of el.childNodes) {
          if (n.nodeType !== 3 || !n.textContent.trim()) continue
          const r = document.createRange(); r.selectNodeContents(n)
          for (const b of r.getClientRects()) texts.push({ b, t: n.textContent.trim().slice(0, 20) })
        }
      }
      for (const pin of root.querySelectorAll(pinSel)) {
        const p = pin.getBoundingClientRect()
        const hit = texts.find(({ b }) => b.left < p.right - 2 && b.right > p.left + 2 && b.top < p.bottom - 2 && b.bottom > p.top + 2)
        if (hit) problems.push(`핀 ${pin.textContent.trim()}이 글자를 가림 “${hit.t}”`)
      }
    }
    if (frameSel) {
      for (const f of root.querySelectorAll(frameSel)) {
        const b = f.getBoundingClientRect()
        const edges = { 왼쪽: b.left - bounds.left, 오른쪽: bounds.right - b.right, 위: b.top - bounds.top, 아래: bounds.bottom - b.bottom }
        for (const [side, d] of Object.entries(edges)) if (Math.abs(d) < gutter && d !== 0) problems.push(`틀이 ${side} 가장자리에 ${Math.round(d)}px로 애매하게 걸침 (${f.className})`)
        if (Object.values(edges).every((d) => d >= gutter) && !f.parentElement.closest(frameSel)) warnings.push(`틀이 네 변 모두 여백을 두고 떠 있음 (${f.className}): 의도한 배치인지 확인`)
      }
    }
    // slide copy outside --exempt, one entry per block of text (inline children join their block)
    const LABEL = /^(H[1-6]|P|B|STRONG|EM|SMALL|LI|DT|DD|TH|TD|FIGCAPTION|CAPTION|LABEL|BLOCKQUOTE)$/
    const blocks = new Map()
    const blockOf = (node) => {
      let pad = false
      for (let a = node.parentElement; a && a !== root; a = a.parentElement) {
        const d = getComputedStyle(a).display
        if (d === 'inline' || d === 'contents') continue
        if (d.startsWith('inline-')) { pad = true; continue }
        return { block: a, pad }
      }
      return { block: root, pad }
    }
    const add = (node, text) => {
      const { block, pad } = blockOf(node)
      if (!blocks.has(block)) blocks.set(block, [])
      blocks.get(block).push(pad ? ` ${text} ` : text)
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.nodeType === 3 ? n.parentElement : n
      if (!el || el.closest('svg, style, script, template') || inExempt(el)) continue
      if (n.nodeType === 1) {
        if (n.tagName === 'BR') add(n, ' ')
        continue
      }
      if (n.textContent.trim() && !el.getClientRects().length) continue
      add(n, n.textContent)
    }
    const lines = []
    for (const [block, parts] of blocks) {
      const text = parts.join('').replace(/\s+/g, ' ').trim()
      if (text) lines.push({ tag: block !== root && LABEL.test(block.tagName) ? block.tagName.toLowerCase() : 'p', text })
    }
    return { problems: [...new Set(problems)], warnings: cover ? [...warnings, '표지로 보고 넘침(잘린 글자)만 검사'] : warnings, lines, cover }
  }, { sizes, exempt, rootSel, coverSel, pinSel, frameSel, gutter, cardSel })
  if (!found.cover) {
    for (const { re, label, titlesOnly, fail } of banned) {
      for (const l of found.lines) {
        if (titlesOnly && l.tag !== 'h1') continue
        const m = l.text.match(re)
        if (!m) continue
        ;(fail ? found.problems : found.warnings).push(`금지 표현(${label}) “${m[0]}”`)
        break
      }
    }
  }
  copy.push({ name: s.name, title: typeof s.title === 'string' ? s.title.replace(/\s+/g, ' ').trim() : '', lines: found.lines })
  let png = null
  if (render && out) {
    png = resolve(out, `${s.name}.png`)
    await page.screenshot({ path: png })
  }
  results.push({ name: s.name, problems: found.problems, warnings: found.warnings, png })
}

if (sheet && out) {
  const cols = 3
  const tiles = results.filter((r) => r.png).map((r) => `<figure><img src="data:image/png;base64,${readFileSync(r.png).toString('base64')}"><figcaption>${r.name.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</figcaption></figure>`).join('')
  const sheetPage = await context.newPage()
  await sheetPage.setViewportSize({ width: 1920, height: 1080 })
  await sheetPage.setContent(`<style>body{margin:0;padding:16px;font:14px sans-serif;display:grid;grid-template-columns:repeat(${cols},1fr);gap:16px;background:#eee}figure{margin:0}img{width:100%;display:block;background:#fff}figcaption{padding:4px 0}</style>${tiles}`)
  await sheetPage.screenshot({ path: sheet, fullPage: true, scale: 'css' })
}
await browser.close()

if (copyOut) {
  const text = copy
    .map((c) => [`=== ${c.name}`, ...(c.title ? [`[title] ${c.title}`] : []), ...c.lines.map((l) => `[${l.tag}] ${l.text}`)].join('\n'))
    .join('\n')
  writeFileSync(copyOut, text + '\n')
  console.error(`문구 ${copy.reduce((n, c) => n + c.lines.length, 0)}줄 (${copy.length}장) -> ${copyOut}`)
}

const failed = results.filter((r) => r.problems.length)
if (asJson) {
  console.log(JSON.stringify({ slides: results, failed: failed.length }, null, 1))
} else {
  for (const r of results) {
    console.log(`${r.problems.length ? '✗' : '✓'} ${r.name}`)
    for (const p of r.problems) console.log(`   - ${p}`)
    for (const w of r.warnings) console.log(`   · ${w}`)
  }
  console.log(failed.length ? `문제 있는 슬라이드 ${failed.length}장` : '모든 슬라이드 통과')
}
process.exit(failed.length ? 1 : 0)
