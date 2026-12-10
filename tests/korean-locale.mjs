import { overwriteGetLocale } from '#lib/paraglide/runtime.js'

// These unit tests assert Korean diagnostics without making a browser request.
overwriteGetLocale(() => 'ko')
