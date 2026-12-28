<script lang="ts">
  import '@fontsource-variable/inter'
  import 'pretendard/dist/web/variable/pretendardvariable.css'
  import '../style.css'
  import { onNavigate } from '$app/navigation'
  import { page } from '$app/state'
  import { registerTools } from '#lib/client.ts'
  import { documentWorkspace, workspaceFromUrl } from '#lib/workspace-url.ts'
  let { children } = $props()
  const mode = $derived(page.url.searchParams.get('tools') === 'compact' ? 'compact' : 'direct')
  onNavigate(({ to, type }) => {
    if (!to) return
    const workspaceParams = to.url.searchParams.getAll('workspace')
    if (workspaceParams.length <= 1 && workspaceFromUrl(to.url) === documentWorkspace) return
    // Let the server resolve the workspace before a new document starts making scoped requests.
    if (type === 'popstate') location.replace(to.url.href)
    else location.assign(to.url.href)
    return new Promise<never>(() => {})
  })
  $effect(() => {
    const controller = new AbortController()
    void registerTools(controller.signal, mode).catch((error) => {
      if (!controller.signal.aborted) console.error(error)
    })
    return () => controller.abort()
  })
</script>

{@render children()}
