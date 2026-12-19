import { getLocale } from '#lib/paraglide/runtime.js'
import type { Source } from './types'
import { renderRuntime } from './render-runtime.ts'
export function frame(s: Source, exporting = false, scripts = true, assetOrigin = '') {
  const css = s.css.replace(/<\/style/gi, '<\\/style')
  const js = s.js.replace(/<\/script/gi, '<\\/script')
  return `<!doctype html><html lang="${getLocale()}"${exporting ? ' data-export' : ''}><head><meta charset="utf-8">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline' blob: data:; img-src data: blob:${assetOrigin && ' ' + assetOrigin}; media-src data: blob:${assetOrigin && ' ' + assetOrigin}; font-src data: blob:${assetOrigin && ' ' + assetOrigin}; worker-src blob:">
 <style>*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden}body{background:#fff;font-family:-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo',sans-serif}${scripts ? '*,*::before,*::after{animation-play-state:paused!important;transition:none!important}' : ''}${css}</style>
 ${scripts ? '<script>' + renderRuntime + '</script>' : ''}
 </head><body>${s.html}${scripts && js ? '<script type="module">' + js + '</script>' : ''}</body></html>`
}
