<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  type Preview = { valid: boolean; expectedCount: number; pages: { path: string; title: string; duplicateOf?: string }[]; assets: { hash: string }[]; failures: { path: string; message: string }[] }
  let { result, onapply }: { result: Preview; onapply: () => void | Promise<void> } = $props()
  let busy = $state(false), error = $state('')
  async function apply() { busy = true; error = ''; try { await onapply() } catch (e) { error = e instanceof Error ? e.message : String(e) } finally { busy = false } }
</script>
<section aria-labelledby="import-title">
  <h2 id="import-title">{m.panel_preview_import()}</h2>
  <p>{m.panel_import_totals({ count: result.expectedCount, assets: result.assets.length, failures: result.failures.length })}</p>
  {#if result.failures.length}<h3>{m.panel_files_to_review()}</h3><ul>{#each result.failures as failure}<li><strong>{failure.path}</strong>: {failure.message}</li>{/each}</ul><p>{m.panel_fix_errors()}</p>{/if}
  {#if result.pages.length}<h3>{m.panel_slides_to_add()}</h3><ul>{#each result.pages as page}<li>{page.title}{#if page.duplicateOf} · {m.panel_duplicate_of({ title: page.duplicateOf })}{/if}</li>{/each}</ul>{/if}
  {#if error}<p role="alert">{error}</p>{/if}
  <button disabled={!result.valid || busy} onclick={apply}>{m.panel_add()}</button>
</section>
