import { defineConfig } from '@inlang/paraglide-js'

export default defineConfig({
  outdir: './src/lib/paraglide',
  strategy: ['preferredLanguage', 'baseLocale'],
  emitTsDeclarations: true,
  // The Node test runner also imports these modules outside Vite.
  outputStructure: 'locale-modules'
})
