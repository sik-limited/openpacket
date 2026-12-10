<script lang="ts">
  import { m } from '#lib/paraglide/messages.js'
  import { api } from '../../../client'
  import type { Project } from '../../../types'
  type Result = {
    revision: number
    version: number
    results: {
      id: string | null
      name: string
      status: 'affected' | 'masked' | 'unchanged' | 'conflict'
      reasons: string[]
    }[]
    unchangedSubmissions: string[]
  }
  let { project, pageId }: { project: Project; pageId: string } = $props()
  let elementId = $state(''), text = $state(''), busy = $state(false), error = $state('')
  let result = $state<Result>()
  const labels = {affected:m.panel_affected(),masked:m.panel_masked(),unchanged:m.panel_unchanged(),conflict:m.panel_needs_review()}
  async function inspect(event: SubmitEvent) {
    event.preventDefault(); if (busy) return
    busy = true; error = ''; result = undefined
    try {
      result = await api<Result>('preview_source_change', {
        projectId: project.id, revision: project.revision, pageId, elementId, text
      })
    } catch (e) { error = e instanceof Error ? e.message : m.panel_impact_error() }
    finally { busy = false }
  }
</script>
<section aria-label={m.panel_original_impact()}>
  <h2>{m.panel_original_impact()}</h2>
  <p>{m.panel_impact_help()}</p>
  <form onsubmit={inspect}>
    <label>{m.panel_element()} <input bind:value={elementId} required maxlength="500" /></label>
    <label>{m.panel_new_text()} <textarea bind:value={text} maxlength="100000"></textarea></label>
    <button aria-disabled={busy}>{busy ? m.panel_checking() : m.panel_check_impact()}</button>
  </form>
  <p role="status">{result ? m.panel_impact_version({ revision: result.revision, version: result.version }) : ''}</p>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if result}
    <ul>{#each result.results as item}<li><strong>{item.name}</strong>: {labels[item.status]}{#each item.reasons as reason}<p>{reason}</p>{/each}</li>{:else}<li>{m.panel_no_slide_groups()}</li>{/each}</ul>
    <p>{m.panel_unaffected({ count: result.unchangedSubmissions.length })}</p>
  {/if}
</section>
<style>form,label{display:grid;gap:.5rem}form{gap:.75rem}textarea{min-height:5rem}li{margin-block:.5rem}</style>
