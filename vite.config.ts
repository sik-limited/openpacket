import adapter from '@sveltejs/adapter-node'
import { paraglideVitePlugin } from '@inlang/paraglide-js'
import { sveltekit } from '@sveltejs/kit/vite'
import { defineConfig } from 'vite'
export default defineConfig({
  plugins: [sveltekit({ adapter: adapter() }), paraglideVitePlugin({ project: './project.inlang' })],
  server: {
    port: 5412,
    watch: { ignored: ['**/.data/**', '**/test-results/**'] },
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.data/**'] }
  },
  // Loaded on demand by auto layout. Discovering it then would reload the page and drop the first layout.
  optimizeDeps: { include: ['elkjs/lib/elk-api.js'] },
  ssr: {
    external: ['playwright', 'pdf-lib'],
    // Atlaskit exposes directory entry points that Node ESM cannot load directly.
    noExternal: ['@atlaskit/pragmatic-drag-and-drop', '@atlaskit/pragmatic-drag-and-drop-auto-scroll']
  }
})
